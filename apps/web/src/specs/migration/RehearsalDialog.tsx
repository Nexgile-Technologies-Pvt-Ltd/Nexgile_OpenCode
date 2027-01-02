/**
 * Enter a rehearsal (RPL-2 step 6): the day, how many records moved, how long it took, two values for each check of the
 * requirements document, and how many records each cleaning rule rejected. Import a table fills the form from a file with the
 * columns `check,old,new` or `rule,rejected`; the file is read here, in the browser, and never sent, and one with any
 * other column is refused, so no record of the data that moves gets in.
 *
 * Each check says as it is typed whether it holds, worked out as the server does (`judgeRehearsal`). A check without
 * values may be left empty: it then does not hold, and the dialog says so. The dialog keeps what was typed after a
 * failure, sends one `Idempotency-Key` per submission (`Submitter`), and reads the document's checks again when it opens
 * and when the server says they changed.
 */
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CreateRehearsalBody, MigrationRehearsal, RehearsalList } from '@nexgile/platform-client'
import { judgeRehearsal, migrationCheckKey, parseRehearsalCsv, type MigrationCheck, type RehearsalCheckResult } from '@nexgile/spec-model/data-migration'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { TABLE_ACCEPT } from '../table-file'
import { CSV_ERROR_KEYS, emptyForm, formFaults, localDay, rehearsalBody, rehearsalProblem, valuesOf, withCsv, type CheckInfo, type RehearsalForm, type RehearsalProblem, type Words } from './model'
import { resultWords } from './RehearsalTable'
import { textOfTable } from './table-text'

type Values = { old: string; new: string }
const NO_VALUES: Values = { old: '', new: '' }
const FIELD = 'h-8 w-full min-w-0 rounded-md border bg-background px-2 text-label-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** One check: its name, what is counted, its two values, and whether it holds. Drawn again only when its own values change. */
const CheckRow = memo(function CheckRow({ check, values, result, fault, busy, onChange }: {
  check: CheckInfo
  values: Values
  result: RehearsalCheckResult
  fault: string | null
  busy: boolean
  onChange(key: string, next: Values): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const key = migrationCheckKey(check.name)
  const said = resultWords(result)
  const typed = values.old.trim() !== '' || values.new.trim() !== ''
  const field = (side: 'old' | 'new', label: string, what: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="break-words text-foreground/70">{what ? t('specs.migration.form.valueOf', { side: label, what }) : label}</span>
      <input
        inputMode="decimal"
        autoComplete="off"
        maxLength={48}
        value={values[side]}
        disabled={busy}
        aria-invalid={fault ? true : undefined}
        aria-describedby={`${id}-state`}
        onChange={(event) => onChange(key, { ...values, [side]: event.target.value })}
        className={`${FIELD} ${fault ? 'border-destructive' : 'border-border'}`}
        data-rehearsal-value={side}
      />
    </label>
  )
  return (
    <fieldset className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2 text-label-sm" data-rehearsal-check={check.name}>
      <legend className="max-w-full break-words px-1 font-medium">{check.name}</legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        {field('old', t('specs.migration.form.old'), check.old)}
        {field('new', t('specs.migration.form.new'), check.new)}
      </div>
      <p id={`${id}-state`} className={fault || (typed && result.state === 'failed') ? 'text-destructive' : 'text-foreground/70'} data-rehearsal-state={fault ? 'fault' : typed ? result.state : 'empty'}>
        {fault ?? (typed ? t(said.key, said.values) : t('specs.migration.form.noValue'))}
        {!fault && check.allowed !== '0' && ` ${t('specs.migration.form.allowed', { allowed: check.allowed })}`}
      </p>
    </fieldset>
  )
})

/** The form itself, apart from the dialog and the requests (unit tests render it with `react-dom/server`). */
export function RehearsalFields({ form, checks, rules, faults, busy, onChange }: {
  form: RehearsalForm
  checks: readonly CheckInfo[]
  rules: RehearsalList['rules']
  /** What stops it, by field; empty until Save is chosen. */
  faults: ReadonlyMap<string, Words>
  busy: boolean
  onChange(change: (form: RehearsalForm) => RehearsalForm): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [rule, setRule] = useState('')
  const [csv, setCsv] = useState<{ text: string; error: boolean } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const said = (field: string) => {
    const words = faults.get(field)
    return words ? t(words.key, words.values) : null
  }
  const values = useMemo(() => valuesOf(form, checks), [form, checks])
  const judged = useMemo(() => judgeRehearsal(checks as readonly MigrationCheck[], values), [checks, values])
  const setValues = useCallback((key: string, next: Values) => onChange((now) => ({ ...now, values: { ...now.values, [key]: next } })), [onChange])
  const free = rules.filter((r) => !form.rejected.some((x) => x.rule === r.id))
  const held = judged.results.filter((r) => r.state === 'held').length

  async function read(chosen: File | undefined) {
    if (!chosen) return
    const text = await textOfTable(chosen)
    if (typeof text !== 'string') {
      setCsv({ text: t(text.key), error: true })
      return
    }
    const out = parseRehearsalCsv(text, { checks: checks.map((c) => c.name), rules: rules.map((r) => r.id) })
    if (!out.ok) {
      setCsv({ text: t(CSV_ERROR_KEYS[out.error], { line: out.line }), error: true })
      return
    }
    onChange((now) => withCsv(now, out))
    setCsv({ text: out.kind === 'checks' ? t('specs.migration.csv.filledChecks', { count: out.checks.length }) : t('specs.migration.csv.filledRules', { count: out.rejected.length }), error: false })
  }

  return (
    <div className="flex min-w-0 flex-col gap-4" data-rehearsal-form="">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField id={`${id}-day`} type="date" label={t('specs.migration.form.day')} min="2000-01-01" max={localDay()} value={form.heldOn} disabled={busy} error={said('heldOn')} onChange={(event) => onChange((now) => ({ ...now, heldOn: event.target.value }))} data-rehearsal-day="" />
        <TextField id={`${id}-records`} inputMode="numeric" autoComplete="off" maxLength={20} label={t('specs.migration.form.records')} hint={t('specs.migration.form.recordsHint')} value={form.records} disabled={busy} error={said('records')} onChange={(event) => onChange((now) => ({ ...now, records: event.target.value }))} data-rehearsal-records="" />
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.migration.form.duration')}</legend>
        <div className="flex flex-wrap items-center gap-3 text-label-sm">
          {(['hours', 'minutes'] as const).map((unit) => (
            <label key={unit} className="flex items-center gap-1.5">
              <input
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={form[unit]}
                disabled={busy}
                aria-invalid={said('duration') ? true : undefined}
                aria-describedby={said('duration') ? `${id}-duration-error` : undefined}
                onChange={(event) => onChange((now) => ({ ...now, [unit]: event.target.value }))}
                className={`h-9 w-20 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${said('duration') ? 'border-destructive' : 'border-border'}`}
                data-rehearsal-duration={unit}
              />
              {t(unit === 'hours' ? 'specs.migration.form.hours' : 'specs.migration.form.minutes')}
            </label>
          ))}
        </div>
        {said('duration') && <p id={`${id}-duration-error`} className="text-label-sm text-destructive">{said('duration')}</p>}
      </fieldset>

      <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-checks`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${id}-checks`} className="text-label-sm font-medium">{t('specs.migration.form.checks')}</h3>
          <SecondaryButton className="px-3 py-1 text-label-sm" disabled={busy} onClick={() => file.current?.click()} aria-describedby={`${id}-csv`} data-rehearsal-import="">{t('specs.migration.csv.import')}</SecondaryButton>
          <input
            ref={file}
            type="file"
            accept={TABLE_ACCEPT}
            hidden
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const chosen = event.target.files?.[0]
              // the same file can be chosen again after it was corrected
              event.target.value = ''
              void read(chosen)
            }}
            data-rehearsal-file=""
          />
        </div>
        <p id={`${id}-csv`} className="text-label-sm text-foreground/70">{t('specs.migration.csv.hint')}</p>
        <p role="status" className={`text-label-sm ${csv?.error ? 'text-destructive' : 'text-foreground'}`} data-rehearsal-csv={csv ? (csv.error ? 'error' : 'filled') : ''}>{csv?.text ?? ''}</p>
        <div className="flex min-w-0 flex-col gap-2">
          {checks.map((check, i) => {
            const key = migrationCheckKey(check.name)
            return <CheckRow key={key} check={check} values={form.values[key] ?? NO_VALUES} result={judged.results[i]!} fault={said(`check:${key}`)} busy={busy} onChange={setValues} />
          })}
        </div>
        <p className="text-label-sm" data-rehearsal-held={held}>{t('specs.migration.form.held', { held, count: judged.results.length })}</p>
      </section>

      {(rules.length > 0 || form.rejected.length > 0) && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-rejected`}>
          <h3 id={`${id}-rejected`} className="text-label-sm font-medium">{t('specs.migration.form.rejected')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.migration.form.rejectedHint')}</p>
          <ul className="flex min-w-0 flex-col gap-2">
            {form.rejected.map((r) => {
              const text = rules.find((x) => x.id === r.rule)?.text
              const fault = said(`rule:${r.rule}`)
              return (
                <li key={r.rule} className="flex min-w-0 flex-col gap-1 text-label-sm" data-rehearsal-rejected={r.rule}>
                  <label className="flex min-w-0 flex-col gap-0.5">
                    <span className="break-words">
                      <span className="font-medium">{r.rule}</span>
                      {text && <span className="text-foreground/70"> {text}</span>}
                    </span>
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={20}
                      value={r.count}
                      disabled={busy}
                      aria-invalid={fault ? true : undefined}
                      aria-describedby={fault ? `${id}-${r.rule}-fault` : undefined}
                      onChange={(event) => onChange((now) => ({ ...now, rejected: now.rejected.map((x) => (x.rule === r.rule ? { ...x, count: event.target.value } : x)) }))}
                      className={`${FIELD} max-w-40 ${fault ? 'border-destructive' : 'border-border'}`}
                    />
                  </label>
                  {fault && <p id={`${id}-${r.rule}-fault`} className="text-destructive">{fault}</p>}
                  <button type="button" disabled={busy} className="self-start rounded-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onChange((now) => ({ ...now, rejected: now.rejected.filter((x) => x.rule !== r.rule) }))}>
                    {t('specs.migration.form.removeRule', { rule: r.rule })}
                  </button>
                </li>
              )
            })}
          </ul>
          {free.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <select value={free.some((r) => r.id === rule) ? rule : ''} disabled={busy} aria-label={t('specs.migration.form.rule')} onChange={(event) => setRule(event.target.value)} className="h-9 min-w-0 max-w-full flex-1 rounded-md border border-border bg-background px-2 text-label-sm" data-rehearsal-rule="">
                <option value="">{t('specs.migration.form.chooseRule')}</option>
                {free.map((r) => <option key={r.id} value={r.id}>{`${r.id} ${r.text}`}</option>)}
              </select>
              <SecondaryButton
                className="px-3 py-1 text-label-sm"
                disabled={busy || !free.some((r) => r.id === rule)}
                onClick={() => {
                  onChange((now) => (now.rejected.some((x) => x.rule === rule) ? now : { ...now, rejected: [...now.rejected, { rule, count: '' }] }))
                  setRule('')
                }}
                data-rehearsal-add-rule=""
              >
                {t('specs.migration.form.addRule')}
              </SecondaryButton>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export function RehearsalDialog({ client, orgId, specId, list, onClose, onSaved }: {
  client: SpecsClient
  orgId: string
  specId: string
  list: Pick<RehearsalList, 'checks' | 'rules'>
  onClose(): void
  onSaved(rehearsal: MigrationRehearsal): void
}) {
  const { t } = useTranslation()
  const [facts, setFacts] = useState(list)
  const [form, setForm] = useState<RehearsalForm>(() => emptyForm(localDay()))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RehearsalProblem | null>(null)
  const open = useRef(true)
  const body = useRef<HTMLDivElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  const submitter = useMemo(
    () => new Submitter<CreateRehearsalBody, MigrationRehearsal>((content, idempotencyKey) => client.call('specs.rehearsals.create', { params: { orgId, specId }, body: content }, { idempotencyKey })),
    [client, orgId, specId],
  )
  /** The document's checks as they are now: someone may have edited its table since the page read it. */
  const readChecks = useCallback(async () => {
    try {
      const now = await client.call('specs.rehearsals.list', { params: { orgId, specId }, query: { limit: 1 } })
      if (open.current) setFacts({ checks: now.checks, rules: now.rules })
    } catch {
      // the checks the page read stay; the server judges by the document in any case
    }
  }, [client, orgId, specId])
  useEffect(() => {
    open.current = true
    void readChecks()
    return () => {
      open.current = false
    }
  }, [readChecks])

  // why it was not saved stands below the last check, which may be out of sight
  useEffect(() => {
    if (problem) notice.current?.scrollIntoView({ block: 'nearest' })
  }, [problem])

  const change = useCallback((next: (form: RehearsalForm) => RehearsalForm) => {
    setForm(next)
    setProblem(null)
  }, [])
  const faults = tried ? formFaults(form, facts, localDay()) : new Map<string, Words>()

  async function save() {
    if (submitter.busy) return
    setTried(true)
    if (formFaults(form, facts, localDay()).size > 0) {
      // the first field at fault, after the dialog has marked it
      setTimeout(() => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(rehearsalBody(form, facts.checks))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onSaved(outcome.value)
    else if (outcome.kind === 'failed') {
      const said = rehearsalProblem(outcome.error)
      setProblem(said)
      if (said.changed) void readChecks()
    }
  }

  return (
    <SettingsDialog
      name="rehearsal"
      title={t('specs.migration.form.title')}
      description={<p>{t('specs.migration.form.description')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || facts.checks.length === 0} aria-disabled={busy} data-rehearsal-save="">
            {busy ? t('specs.migration.form.saving') : t('specs.migration.form.save')}
          </PrimaryButton>
        </>
      }
    >
      <div ref={body} className="contents">
        <RehearsalFields form={form} checks={facts.checks} rules={facts.rules} faults={faults} busy={busy} onChange={change} />
      </div>
      {faults.size > 0 && <p role="alert" className="text-label-sm text-destructive" data-rehearsal-faults={faults.size}>{t('specs.migration.form.faults', { count: faults.size })}</p>}
      <div ref={notice} className={problem ? undefined : 'hidden'}>
        <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void save() : undefined} retrying={busy} />
      </div>
    </SettingsDialog>
  )
}
