/**
 * The import of a list of calls or of a coverage file (DBR-8): a person picks the file, the platform reads it and says what it
 * holds, and the person says where it is from, what its names are and which days it counts. A period of less than 13 months is
 * warned about before anything is stored: what runs once a year may not be in it.
 *
 * The file is read again with the import and is not kept.
 */
import { serverNow } from '../../server-clock'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { UNUSED_CODE_LIMITS, type CheckedUsageList, type UsageList, type UsageListFile, type UsageListKind } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { fileOf, todayOf } from '../config-tables/model'
import { describedBy, Labelled } from '../demands/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { CALL_KINDS, formOfFile, isShortPeriod, LIST_KIND_KEYS, listBodyOf, listFaults, tooLarge, unusedProblem, USAGE_ACCEPT, type ListField, type ListForm } from './model'

const L = UNUSED_CODE_LIMITS

export interface ImportListDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  onImported(list: UsageList): void
  onClose(): void
}

/** What was read from the file that is chosen. */
interface Read {
  file: UsageListFile
  checked: CheckedUsageList
}

export function ImportListDialog({ orgId, projectId, client, onImported, onClose }: ImportListDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [today] = useState(() => todayOf(new Date(serverNow())))
  const input = useRef<HTMLInputElement>(null)
  const [read, setRead] = useState<Read | null>(null)
  const [form, setForm] = useState<ListForm>({ name: '', kind: '', from: '', to: '' })
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [pressed, setPressed] = useState(false)
  const reading = useRef(0)
  /** What the platform read last: the file that filled the form in. */
  const filledBy = useRef<CheckedUsageList | null>(null)
  const submitter = useMemo(
    () => new Submitter<{ read: Read; form: ListForm }, UsageList>(({ read: { file, checked }, form: chosen }, idempotencyKey) => client.call('specs.unusedCode.importList', { params: { orgId, projectId }, body: listBodyOf(file, checked, chosen) }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const faults = listFaults(form, today)
  const shown = (field: ListField): string | null => (pressed && faults[field] ? t(faults[field].key, faults[field].values) : null)
  const said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (problem) said.current?.scrollIntoView({ block: 'nearest' })
  }, [problem])

  const change = (next: Partial<ListForm>) => {
    setForm((was) => ({ ...was, ...next }))
    setProblem(null)
  }

  /** Has the platform read a file, or another sheet of the one that is chosen. */
  async function check(from: () => Promise<UsageListFile>, sheet?: string) {
    const mine = ++reading.current
    setBusy('reading')
    setProblem(null)
    setPressed(false)
    if (sheet === undefined) setRead(null)
    try {
      const file = await from()
      const checked = await client.call('specs.unusedCode.checkList', { params: { orgId, projectId }, body: { file, ...(sheet === undefined ? {} : { sheet }) } })
      if (mine !== reading.current) return
      setRead({ file, checked })
      const before = filledBy.current
      filledBy.current = checked
      setForm((was) => formOfFile(checked, was, before))
    } catch (error) {
      if (mine === reading.current) setProblem(unusedProblem(error))
    }
    if (mine === reading.current) setBusy(null)
  }

  function pick(file: File) {
    // both are refused before anything is sent: the platform would say of an empty one only that it is no file
    if (file.size > 0 && file.size <= L.fileBytes) return void check(() => fileOf(file))
    reading.current++
    setRead(null)
    setBusy(null)
    setProblem(file.size === 0 ? { key: 'specs.tableFile.empty' } : tooLarge())
  }

  async function send() {
    if (!read || busy) return
    setPressed(true)
    const first = (['name', 'kind', 'from', 'to'] as const).find((field) => faults[field])
    if (first) return void document.getElementById(`${id}-${first}`)?.focus()
    setBusy('importing')
    setProblem(null)
    const outcome = await submitter.submit({ read, form })
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'done') return onImported(outcome.value)
    setProblem(unusedProblem(outcome.error))
    setBusy(null)
  }

  const off = busy !== null
  const period = form.from !== '' && form.to !== '' && form.from <= form.to
  return (
    <SettingsDialog
      name="import-usage-list"
      wide="xl"
      scrollBody
      title={t('specs.unusedCode.import.title')}
      description={<p className="max-w-3xl">{t('specs.unusedCode.import.help')}</p>}
      busy={busy === 'importing'}
      onClose={onClose}
      onSubmit={() => void send()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy === 'importing'}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!read || off} aria-disabled={!read || off} data-usage-submit="">{t(busy === 'importing' ? 'specs.configTables.import.importing' : 'specs.configTables.import.submit')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-label-sm font-medium">{t('specs.configTables.import.file')}</p>
        <input
          ref={input}
          type="file"
          accept={USAGE_ACCEPT}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (picked) pick(picked)
          }}
          data-usage-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton className="gap-2" onClick={() => input.current?.click()} disabled={busy === 'importing'} aria-describedby={`${id}-file-hint`} data-usage-choose="">
            <FileUp aria-hidden="true" className="size-4 shrink-0" />
            {t(read ? 'specs.configTables.import.chooseOther' : 'specs.configTables.import.choose')}
          </SecondaryButton>
          <span role="status" className="min-w-0 text-label-sm wrap-anywhere" data-usage-chosen="">
            {busy === 'reading' ? t('specs.configTables.import.reading') : read ? t('specs.unusedCode.import.holds', { count: read.checked.entries, file: read.file.name, names: formatNumber(read.checked.entries), called: formatNumber(read.checked.seen) }) : ''}
          </span>
        </div>
        <p id={`${id}-file-hint`} className="text-label-sm text-foreground/70">{t('specs.unusedCode.import.fileHint', { max: formatNumber(L.entries), megabytes: formatNumber(L.fileBytes / 1024 / 1024) })}</p>
      </div>
      {read && (
        <>
          {read.checked.sheets.length > 1 && (
            <Labelled id={`${id}-sheet`} label={t('specs.configTables.import.sheet')}>
              <select id={`${id}-sheet`} className={SPECS_FIELD} value={read.checked.sheet ?? ''} disabled={off} onChange={(event) => void check(async () => read.file, event.target.value)} data-usage-sheet="">
                {read.checked.sheets.map((sheet) => <option key={sheet} value={sheet}>{sheet}</option>)}
              </select>
            </Labelled>
          )}
          <Sample checked={read.checked} />
          {read.checked.dropped > 0 && <Notice tone="info">{t('specs.unusedCode.import.dropped', { count: read.checked.dropped, names: formatNumber(read.checked.dropped) })}</Notice>}
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField id={`${id}-name`} label={t('specs.unusedCode.import.name')} hint={t('specs.unusedCode.import.nameHint')} error={shown('name')} value={form.name} maxLength={L.listNameChars} disabled={off} autoComplete="off" onChange={(event) => change({ name: event.target.value })} data-usage-name="" />
            {read.checked.format === 'table' ? (
              <Labelled id={`${id}-kind`} label={t('specs.unusedCode.import.kind')} hint={t('specs.unusedCode.import.kindHint')} fault={shown('kind')}>
                <select id={`${id}-kind`} className={SPECS_FIELD} value={form.kind} disabled={off} onChange={(event) => change({ kind: event.target.value as UsageListKind })} {...describedBy(`${id}-kind`, { hint: 'kind', fault: shown('kind') })} data-usage-kind="">
                  {form.kind === '' && <option value="">{t('specs.unusedCode.import.kindChoose')}</option>}
                  {CALL_KINDS.map((kind) => <option key={kind} value={kind}>{t(LIST_KIND_KEYS[kind])}</option>)}
                </select>
              </Labelled>
            ) : (
              <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-usage-coverage={read.checked.format}>
                <p className="font-medium">{t('specs.unusedCode.import.kind')}</p>
                <p>{t(LIST_KIND_KEYS.coverage)}</p>
                <p className="text-foreground/70">{t('specs.unusedCode.import.coverageHint')}</p>
              </div>
            )}
            <TextField id={`${id}-from`} type="date" min="1970-01-01" max={today} label={t('specs.unusedCode.import.from')} hint={t('specs.unusedCode.import.fromHint')} error={shown('from')} value={form.from} disabled={off} onChange={(event) => change({ from: event.target.value })} data-usage-from="" />
            <TextField id={`${id}-to`} type="date" min={form.from || '1970-01-01'} max={today} label={t('specs.unusedCode.import.to')} hint={t('specs.unusedCode.import.toHint')} error={shown('to')} value={form.to} disabled={off} onChange={(event) => change({ to: event.target.value })} data-usage-to="" />
          </div>
          <div role="status" className="empty:hidden" data-usage-warning="">{period && isShortPeriod(form.from, form.to) && <Notice tone="info"><strong className="font-medium">{t('specs.unusedCode.import.short', { months: L.wholeYearMonths })}</strong></Notice>}</div>
        </>
      )}
      <div ref={said} data-usage-problem={problem?.key}><SpecsProblemNotice problem={problem} /></div>
    </SettingsDialog>
  )
}

/** The names of the file that were called most: enough to see that the right column was read. */
export function Sample({ checked }: { checked: Pick<CheckedUsageList, 'sample'> }) {
  const { t } = useTranslation()
  if (checked.sample.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm">
      <p className="font-medium">{t('specs.unusedCode.import.sample')}</p>
      <ul className={SPECS_LIST} data-usage-sample={checked.sample.length}>
        {checked.sample.map((entry) => (
          <li key={`${entry.file ?? ''}:${entry.name}`} className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1 px-3 py-2">
            <span className="min-w-0 font-mono wrap-anywhere"><bdi>{entry.name}</bdi>{entry.file !== null && <span className="text-foreground/70"> <bdi>{entry.file}</bdi></span>}</span>
            <span className="tabular-nums">{t('specs.unusedCode.import.calls', { count: entry.calls, calls: formatNumber(entry.calls) })}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
