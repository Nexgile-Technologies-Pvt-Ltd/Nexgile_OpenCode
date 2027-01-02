/** What is asked before test data is made, changed or used (OLD-8). */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_DATA_LIMITS, TEST_DATA_USED_BY, type TestCaseSummary, type TestDataSetDetail, type TestDataUsedBy } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { LoadingStatus } from '../../../shell/LoadingState'
import { nameProps } from '../../../shell/display'
import { CardChoice } from '../../components/CardChoice'
import { SpecsProblemNotice } from '../../components/parts'
import { BothChanged } from '../../components/SavedMeanwhile'
import { SPECS_AREA, SPECS_FIELD } from '../../components/specs-styles'
import { useLiveForm } from '../../edit-version'
import { sendUnlessSo } from '../../hooks/already-so'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useSendOf } from '../../hooks/use-send'
import { useUnsaved } from '../../hooks/useUnsaved'
import { describedBy, Field } from '../../parity/parts'
import { Submitter } from '../../submission'
import { CASE_TABLES, dataBody, dataProblem, dayIn, FILE_FAULT_KEYS, fileFault, tableName, USED_BY_KEYS, withRows } from './model'
import { THUMB } from './parts'
import { uploadTestData, type DataFile, type DataUploadProgress, type UploadValues } from './upload'

export interface ProjectParams {
  orgId: string
  projectId: string
}

/** What the made-up rows are for, in the person's words: the agent writes the plan from it, and our own code the rows. */
export function MadeUpDialog({ isAgentOn, onClose, onAsk }: { isAgentOn: boolean; onClose(): void; onAsk(what: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [what, setWhat] = useState('')
  const [touched, setTouched] = useState(false)
  const isMissing = touched && what.trim() === ''
  return (
    <SettingsDialog
      name="test-data-made-up"
      wide
      title={t('specs.tests.data.ask.title')}
      description={<p>{t('specs.tests.data.ask.text')}</p>}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (what.trim() === '') return void document.getElementById(id)?.focus()
        if (isAgentOn) onAsk(what.trim())
      }}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={!isAgentOn} data-ask-made-up="">{t('specs.tests.data.ask.button')}</PrimaryButton>
        </>
      }
    >
      {!isAgentOn && <Notice tone="info">{t('specs.tests.data.ask.agentOff')}</Notice>}
      <Field id={id} label={t('specs.tests.data.ask.label')} hint={t('specs.tests.data.ask.hint')} fault={isMissing ? t('specs.tests.data.ask.missing') : null}>
        <textarea id={id} rows={4} maxLength={2_000} className={SPECS_AREA} value={what} disabled={!isAgentOn} onChange={(event) => setWhat(event.target.value)} aria-invalid={isMissing || undefined} aria-describedby={describedBy(id, true, isMissing)} data-made-up-what="" />
      </Field>
    </SettingsDialog>
  )
}

/** Who may use a set, as two cards. */
function UsedByChoice({ value, busy, onPick }: { value: TestDataUsedBy; busy: boolean; onPick(value: TestDataUsedBy): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p id={id} className="text-label-sm font-medium">{t('specs.tests.data.usedBy.label')}</p>
      <CardChoice
        label={{ by: id }}
        name="used-by"
        value={value}
        busy={busy}
        options={TEST_DATA_USED_BY.map((one) => ({ value: one, name: t(USED_BY_KEYS[one]), hint: t(one === 'project' ? 'specs.tests.data.usedBy.projectHint' : 'specs.tests.data.usedBy.editorsHint') }))}
        onPick={onPick}
      />
    </div>
  )
}

/** The field for the last day of a set. */
function LastDay({ value, isReal, busy, fault, onChange }: { value: string; isReal: boolean; busy: boolean; fault: string | null; onChange(value: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [today] = useState(() => serverNow())
  return (
    <Field id={id} label={t(isReal ? 'specs.tests.data.until.label' : 'specs.tests.data.until.labelOptional')} hint={t(isReal ? 'specs.tests.data.until.hintReal' : 'specs.tests.data.until.hint', { max: TEST_DATA_LIMITS.realDays })} fault={fault}>
      <input
        id={id}
        type="date"
        className={SPECS_FIELD}
        value={value}
        min={dayIn(today, 0)}
        max={isReal ? dayIn(today, TEST_DATA_LIMITS.realDays) : undefined}
        required={isReal}
        disabled={busy}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={fault ? true : undefined}
        aria-describedby={describedBy(id, true, fault !== null)}
        data-until=""
      />
    </Field>
  )
}

/** Whether a day fits: what the server says too, before anything is sent. */
const dayFault = (day: string, isReal: boolean, now: number): string | null => {
  if (day === '') return isReal ? 'specs.tests.data.errors.dayMissing' : null
  if (day < dayIn(now, 0)) return 'specs.tests.data.errors.past'
  return isReal && day > dayIn(now, TEST_DATA_LIMITS.realDays) ? 'specs.tests.data.errors.tooLate' : null
}

const MiB = 1024 * 1024
const PROGRESS: Readonly<Record<DataUploadProgress['phase'], string>> = { hashing: 'specs.tests.data.upload.hashing', uploading: 'specs.tests.data.upload.uploading' }

/** The files of a harmless or a real set: name, tables, who uses it, until when, and why (real). */
export function UploadDialog({ way, params, client, send: upload = uploadTestData, onClose, onMade }: {
  way: 'harmless' | 'real'
  params: ProjectParams
  client: SpecsClient
  /** Tests send nothing. */
  send?: typeof uploadTestData
  onClose(): void
  onMade(set: TestDataSetDetail): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const isReal = way === 'real'
  const [name, setName] = useState('')
  const [files, setFiles] = useState<readonly DataFile[]>([])
  const [usedBy, setUsedBy] = useState<TestDataUsedBy>(isReal ? 'editors' : 'project')
  const [until, setUntil] = useState('')
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [progress, setProgress] = useState<DataUploadProgress | null>(null)
  const { busy, problem, send } = useSendOf(dataProblem, () => undefined)
  const stop = useRef<AbortController | null>(null)
  useUnsaved(progress !== null, 'specs.uploads.leaving')
  useEffect(() => () => stop.current?.abort(), [])
  // the same values sent again after a lost answer make one set; after an upload that broke off, whose set is deleted, they make a new one
  const deleted = useRef(0)
  const once = useMemo(
    () =>
      new Submitter(({ values }: { values: UploadValues; files: ReadonlyArray<{ name: string; size: number }>; deleted: number }, idempotencyKey) => {
        stop.current = new AbortController()
        return upload({ client }, params, values, { idempotencyKey, signal: stop.current.signal, onProgress: setProgress, onDeleted: () => void (deleted.current += 1) })
      }),
    [client, params, upload],
  )
  const faults = {
    name: name.trim() === '' ? t('specs.tests.data.name.missing') : null,
    files: files.length === 0 ? t('specs.tests.data.upload.fault.none') : null,
    until: ((key) => key && t(key, { max: TEST_DATA_LIMITS.realDays }))(dayFault(until, isReal, serverNow())),
    reason: isReal && reason.trim().length < TEST_DATA_LIMITS.reasonMinChars ? t('specs.tests.data.real.reasonMissing', { min: TEST_DATA_LIMITS.reasonMinChars }) : null,
  }
  const wrong = fileFault(files.map(({ file }) => file))
  const filesFault = wrong ? t(FILE_FAULT_KEYS[wrong.fault], { name: wrong.name, max: formatNumber(wrong.fault === 'tooMany' ? TEST_DATA_LIMITS.files : TEST_DATA_LIMITS.bytes / MiB) }) : touched ? faults.files : null
  const shown = (fault: string | null) => (touched ? fault : null)
  const submit = () => {
    setTouched(true)
    const first = faults.name ? 'name' : wrong || faults.files ? 'files' : faults.reason ? 'reason' : faults.until ? 'until' : null
    if (first) {
      const place = document.getElementById(`${id}-${first}`)
      return void (place?.matches('input, textarea') ? place : place?.querySelector<HTMLElement>('input'))?.focus()
    }
    const values: UploadValues = { way, name, files, usedBy, keepUntil: until || null, reason }
    void send(async () => {
      const outcome = await once.submit({ values, files: files.map(({ file }) => ({ name: file.name, size: file.size })), deleted: deleted.current })
      setProgress(null)
      if (outcome.kind === 'failed') {
        if (stop.current?.signal.aborted) return
        throw outcome.error
      }
      if (outcome.kind === 'done') onMade(outcome.value)
    })
  }
  const close = () => {
    stop.current?.abort()
    onClose()
  }
  return (
    <SettingsDialog
      name={`test-data-${way}`}
      wide="lg"
      scrollBody
      title={t(isReal ? 'specs.tests.data.upload.titleReal' : 'specs.tests.data.upload.title')}
      description={<p>{t(isReal ? 'specs.tests.data.upload.textReal' : 'specs.tests.data.upload.text', { hours: TEST_DATA_LIMITS.originalHours })}</p>}
      busy={busy}
      onClose={close}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={close} data-upload-stop="">{t(busy ? 'specs.tests.data.upload.stop' : 'specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={busy} aria-disabled={busy} data-upload-send="">{t(busy ? 'specs.tests.data.upload.busy' : 'specs.tests.data.upload.send')}</PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-name`} label={t('specs.tests.data.name.label')} fault={shown(faults.name)}>
        <input id={`${id}-name`} className={SPECS_FIELD} autoComplete="off" maxLength={TEST_DATA_LIMITS.nameChars} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={shown(faults.name) ? true : undefined} aria-describedby={describedBy(`${id}-name`, false, shown(faults.name) !== null)} data-data-name="" />
      </Field>
      <div className="flex min-w-0 flex-col gap-2" data-data-files={files.length}>
        <Field id={`${id}-files`} label={t('specs.tests.data.upload.files')} hint={t('specs.tests.data.upload.filesHint', { files: TEST_DATA_LIMITS.files, max: TEST_DATA_LIMITS.bytes / MiB, rows: formatNumber(TEST_DATA_LIMITS.rows) })} fault={filesFault}>
          <input
            id={`${id}-files`}
            type="file"
            multiple
            accept=".csv,.tsv,.txt,text/csv"
            className={`${SPECS_FIELD} py-2`}
            disabled={busy}
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])]
              if (picked.length === 0) return
              setFiles(picked.map((file) => ({ file, hasHeadings: true })))
              if (name.trim() === '') setName(tableName(picked[0]!.name))
            }}
            aria-invalid={filesFault ? true : undefined}
            aria-describedby={describedBy(`${id}-files`, true, filesFault !== null)}
          />
        </Field>
        {files.length > 0 && (
          <ul className="flex min-w-0 flex-col gap-1">
            {files.map(({ file, hasHeadings }, i) => (
              <li key={`${i} ${file.name}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 text-label-sm">
                <bdi id={`${id}-file-${i}`} className="min-w-0 flex-1 basis-40 wrap-anywhere">{file.name}</bdi>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-4 accent-accent" checked={hasHeadings} disabled={busy} aria-describedby={`${id}-file-${i}`} onChange={(event) => setFiles(files.map((f, j) => (j === i ? { ...f, hasHeadings: event.target.checked } : f)))} data-has-headings={i} />
                  {t('specs.tests.data.upload.hasHeadings')}
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      {isReal && (
        <Field id={`${id}-reason`} label={t('specs.tests.data.real.reasonLabel')} hint={t('specs.tests.data.real.reasonHint')} fault={shown(faults.reason)}>
          <textarea id={`${id}-reason`} rows={3} className={SPECS_AREA} maxLength={TEST_DATA_LIMITS.reasonChars} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} aria-invalid={shown(faults.reason) ? true : undefined} aria-describedby={describedBy(`${id}-reason`, true, shown(faults.reason) !== null)} data-data-reason="" />
        </Field>
      )}
      <UsedByChoice value={usedBy} busy={busy} onPick={setUsedBy} />
      <div id={`${id}-until`}><LastDay value={until} isReal={isReal} busy={busy} fault={shown(faults.until)} onChange={setUntil} /></div>
      <div role="status" className="flex flex-col gap-1 text-label-sm empty:hidden">
        {progress && (
          <>
            <span>{t(PROGRESS[progress.phase], { percent: progress.percent })}</span>
            <progress className="h-1.5 w-full" max={100} value={progress.phase === 'hashing' ? undefined : progress.percent} aria-hidden="true" />
          </>
        )}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Name, who uses it and the last day of a set that is there. */
export function EditSetDialog({ set, params, client, mayChangeReal, onClose, onStale, onSaved }: {
  set: Pick<TestDataSetDetail, 'id' | 'name' | 'usedBy' | 'keepUntil' | 'way' | 'version'>
  params: { orgId: string }
  client: SpecsClient
  /** For whom and until when real data is there is an owner's decision. */
  mayChangeReal: boolean
  onClose(): void
  onStale(): void
  onSaved(set: TestDataSetDetail): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const isReal = set.way === 'real'
  const { values, set: change, theirs } = useLiveForm(set, (of) => ({ name: of.name, usedBy: of.usedBy, until: of.keepUntil ?? '' }))
  const { name, usedBy, until } = values
  const { busy, problem, send } = useSendOf(dataProblem, onStale)
  const isNameMissing = name.trim() === ''
  const wrongDay = until === (set.keepUntil ?? '') ? null : dayFault(until, isReal, serverNow())
  const mayChangeUse = !isReal || mayChangeReal
  const save = () => {
    if (isNameMissing) return void document.getElementById(id)?.focus()
    if (wrongDay) return
    const body = {
      version: set.version,
      ...(name.trim() === set.name ? {} : { name: name.trim() }),
      ...(usedBy === set.usedBy ? {} : { usedBy }),
      ...(until === (set.keepUntil ?? '') ? {} : { keepUntil: until || null }),
    }
    const { version: _seen, ...asked } = body
    const at = { ...params, setId: set.id }
    void send(async () => onSaved(await sendUnlessSo(asked, () => client.call('specs.testData.update', { params: at, body }), () => client.call('specs.testData.get', { params: at }))))
  }
  return (
    <SettingsDialog
      name="test-data-edit"
      wide
      title={t('specs.tests.data.edit.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={busy} aria-disabled={busy} data-edit-save="">{t(busy ? 'specs.tests.data.edit.busy' : 'specs.tests.data.edit.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.tests.data.name.label')} fault={isNameMissing ? t('specs.tests.data.name.missing') : null}>
        <input id={id} className={SPECS_FIELD} autoComplete="off" maxLength={TEST_DATA_LIMITS.nameChars} value={name} disabled={busy} onChange={(event) => change({ name: event.target.value })} aria-invalid={isNameMissing || undefined} aria-describedby={describedBy(id, false, isNameMissing)} data-data-name="" />
      </Field>
      {mayChangeUse ? (
        <>
          <UsedByChoice value={usedBy} busy={busy} onPick={(next) => change({ usedBy: next })} />
          <LastDay value={until} isReal={isReal} busy={busy} fault={wrongDay && t(wrongDay, { max: TEST_DATA_LIMITS.realDays })} onChange={(next) => change({ until: next })} />
        </>
      ) : (
        <p className="text-label-sm text-secondary">{t('specs.tests.data.errors.ownersOnly')}</p>
      )}
      <BothChanged
        fields={[
          theirs.name !== undefined && [t('specs.tests.data.name.label'), theirs.name],
          theirs.usedBy !== undefined && [t('specs.tests.data.usedBy.label'), t(USED_BY_KEYS[theirs.usedBy])],
          theirs.until !== undefined && [t(isReal ? 'specs.tests.data.until.label' : 'specs.tests.data.until.labelOptional'), theirs.until && formatDate(`${theirs.until}T00:00:00Z`, { timeZone: 'UTC' })],
        ]}
      />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

const SEARCH_SETTLE_MS = 300

/** Which test case names the chosen rows. A draft is kept first, since a test names only what stays. */
export function UseInCaseDialog({ set, table, rows, params, client, keep, onClose, onStale, onUsed }: {
  set: Pick<TestDataSetDetail, 'id' | 'name' | 'state'>
  table: { position: number; name: string }
  /** Their numbers. */
  rows: readonly number[]
  params: ProjectParams
  client: SpecsClient
  /** Keeps the draft; its answer is the kept set. */
  keep: (() => Promise<void>) | null
  onClose(): void
  onStale(): void
  onUsed(testCase: TestCaseSummary): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ items: readonly TestCaseSummary[]; isMore: boolean } | null>(null)
  const [readProblem, setReadProblem] = useState<ReturnType<typeof dataProblem> | null>(null)
  const [chosen, setChosen] = useState<TestCaseSummary | null>(null)
  const [fault, setFault] = useState<string | null>(null)
  const { busy, problem, send } = useSendOf(dataProblem, onStale)
  const reads = useRef(0)
  useEffect(() => {
    const mine = ++reads.current
    const timer = setTimeout(() => {
      const words = q.trim()
      client.call('specs.testCases.list', { params, query: { ...(words ? { q: words } : {}), limit: 20 } }).then(
        (page) => {
          if (mine !== reads.current) return
          setFound({ items: page.items.filter((c) => c.status !== 'deprecated'), isMore: page.nextCursor !== null })
          setReadProblem(null)
        },
        (error: unknown) => {
          if (mine === reads.current) setReadProblem(dataProblem(error))
        },
      )
    }, q === '' ? 0 : SEARCH_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [client, params, q])
  useEffect(() => () => { reads.current += 1 }, [])
  const save = () => {
    if (!chosen) return setFault(t('specs.tests.data.use.missing'))
    setFault(null)
    void send(async () => {
      const at = { orgId: params.orgId, caseId: chosen.id }
      const before = dataBody((await client.call('specs.testData.ofCase', { params: at })).items)
      const next = withRows(before, { setId: set.id, table: table.position, rows })
      if ('fault' in next) return setFault(t(next.fault === 'too_many_rows' ? 'specs.tests.data.use.tooManyRows' : 'specs.tests.data.use.tooManyTables', { max: next.fault === 'too_many_rows' ? TEST_DATA_LIMITS.caseRows : CASE_TABLES }))
      await keep?.()
      await client.call('specs.testData.setOfCase', { params: at, body: { items: next.items, was: before } })
      onUsed(chosen)
    })
  }
  return (
    <SettingsDialog
      name="test-data-use"
      wide
      title={t('specs.tests.data.use.title')}
      description={<p>{t(keep ? 'specs.tests.data.use.textDraft' : 'specs.tests.data.use.text', { count: rows.length, table: table.name })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={busy} aria-disabled={busy} data-use-save="">{t(busy ? 'specs.tests.data.use.busy' : 'specs.tests.data.use.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.tests.data.use.search')}>
        <input id={id} type="search" className={SPECS_FIELD} value={q} disabled={busy} autoComplete="off" placeholder={t('specs.tests.filters.searchHint')} onChange={(event) => setQ(event.target.value)} data-use-search="" />
      </Field>
      <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={fault ? `${id}-pick` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.tests.data.use.legend')}</legend>
        {!found && !readProblem && <LoadingStatus>{t('specs.tests.data.use.loading')}</LoadingStatus>}
        <SpecsProblemNotice problem={readProblem} />
        {found?.items.length === 0 && <p className="text-label-sm text-secondary" data-use-none="">{t(q.trim() ? 'specs.tests.data.use.noneFound' : 'specs.tests.data.use.none')}</p>}
        <div className="max-h-64 min-w-0 overflow-y-auto">
          {(found?.items ?? []).map((c) => (
            <label key={c.id} className="flex min-h-11 min-w-0 items-center gap-2 text-label-sm wrap-anywhere" data-use-case={c.key}>
              <input type="radio" name={`${id}-case`} className="size-4 shrink-0 accent-accent" checked={chosen?.id === c.id} disabled={busy} onChange={() => setChosen(c)} />
              <span className="shrink-0 font-mono text-secondary">{c.key}</span>
              <span {...nameProps(c.title, 200)} />
            </label>
          ))}
        </div>
        {found?.isMore && <p className="text-label-sm text-secondary">{t('specs.tests.data.use.more')}</p>}
        {fault && <p id={`${id}-pick`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
