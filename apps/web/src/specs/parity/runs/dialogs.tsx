/**
 * RPL-6: the dialogs of the compared runs: the differences of a day, the decision on one or more kinds of differences, an
 * expected difference, the rows behind a kind, how many runs without a new difference are enough, and what goes away.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { PARITY_RUN_LIMITS, TEST_BUG_LIMITS, type DecidedRunGroups, type DecideRunGroupsBody, type ImportedRun, type ParityItem, type ParityRun, type ParityRunRow, type ParityRuns, type RunGroup, type RunRule } from '@nexgile/platform-client'
import { numberField, readWhole, twoWays, wholeWithin } from '../../typed-numbers'
import { unlessGone } from '../../specs-errors'
import { formatBytes, formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { reasonOf } from '../../../shell/errors'
import { FOUND_MORE } from '../../components/FoundMore'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_FIELD } from '../../components/SpecsScreen'
import { useEditVersion, withTheirs } from '../../edit-version'
import { useRequestKey } from '../../hooks/useRequestKey'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useVersionTimes } from '../../versions/parts'
import type { ParityProblem } from '../model'
import { describedBy, Field } from '../parts'
import { FileGone, TABLE_ACCEPT, tableBody } from '../../table-file'
import { bugDraft, dayOf, decimalMark, DECISION_HINT_KEYS, DECISIONS, hasAmount, kindName, knownFromNow, readRule, ruleForm, ruleOver, runsProblem, startOf, STATE_KEYS, WHEN_KEYS, WHEN_KINDS, type Decision, type Fault, type RuleField, type RuleForm, type WhenKind } from './model'

const AREA = `${SPECS_FIELD} min-h-16 py-2`
const FAULT = 'text-label-sm text-destructive'
export interface RunsParams {
  orgId: string
  projectId: string
  planId: string
}
export interface DialogProps {
  client: SpecsClient
  params: RunsParams
  onClose(): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}

/** One request at a time; its problem stays until the next. */
export function useSave(onStale: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const running = useRef(false)
  async function run(action: () => Promise<void>, onError?: (error: unknown) => boolean) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      if (!onError?.(error)) {
        const found = runsProblem(error)
        setProblem(found)
        if (found.stale) onStale()
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, run, setProblem }
}

function Buttons({ busy, disabled = false, onClose, save }: { busy: boolean; disabled?: boolean; onClose(): void; save: string }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy || disabled} aria-disabled={busy || disabled} data-runs-save="">{busy ? t('specs.parity.form.saving') : save}</PrimaryButton>
    </>
  )
}
const focusOn = (id: string) => document.getElementById(id)?.focus()

// ---- a run ----

/** The first lines of a file, as the API reads them. */
const EXAMPLE = ['case,field,old,new,group', '1001,Shipping cost,4.90,0.00,AT', '1002,Tax,1.30,1.31,'].join('\n')
const isJson = (file: File) => /\.json$/i.test(file.name) || file.type === 'application/json'

/** The differences of one day: a file with the number of cases that were compared. */
export function ImportDialog({ client, params, now, onClose, onStale, onImported }: DialogProps & { now: Date; onImported(answer: ImportedRun): void }) {
  const { t } = useTranslation()
  const { day: dayWords } = useVersionTimes()
  const id = useId()
  const { busy, problem, run, setProblem } = useSave(onStale)
  const [day, setDay] = useState(() => dayOf(now))
  const [cases, setCases] = useState('')
  /** `read`: from the file. What the person chose stays. */
  const [decimal, setDecimal] = useState<{ mark: 'point' | 'comma'; by: 'nobody' | 'read' | 'person' }>({ mark: 'point', by: 'nobody' })
  const [file, setFile] = useState<File | null>(null)
  const [touched, setTouched] = useState(false)
  const [asked, setAsked] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const count = readWhole(cases)
  const two = twoWays(cases, { isWhole: true })
  const faults = {
    day: day === '' ? t('specs.parityRuns.import.dayMissing') : null,
    cases: two ? t(two.key, two.values) : count === null || count < 0 || count > PARITY_RUN_LIMITS.cases ? t('specs.parityRuns.import.casesMissing', { max: formatNumber(PARITY_RUN_LIMITS.cases) }) : null,
    file: !file ? t('specs.parityRuns.import.fileMissing') : file.size === 0 ? t('specs.tableFile.empty') : file.size > PARITY_RUN_LIMITS.bytes ? t('specs.parityRuns.import.fileTooLarge', { max: formatBytes(PARITY_RUN_LIMITS.bytes) }) : null,
  }
  const wrong = (['day', 'cases', 'file'] as const).find((f) => faults[f] !== null)
  const shown = (f: keyof typeof faults) => (touched ? faults[f] : null)

  const send = (replace: boolean) =>
    run(
      async () => {
        const body = await tableBody(file!)
        onImported(
          await client.call(
            'specs.parityRuns.import',
            { params, query: { day, cases: count!, decimal: decimal.mark, replace: replace ? 'true' : 'false' } },
            { rawBody: isJson(file!) ? { ...body, contentType: 'application/json' } : body },
          ),
        )
      },
      (error) => {
        setAsked(reasonOf(error) === 'parity_run_exists')
        if (error instanceof FileGone) {
          setFile(null)
          setProblem({ key: 'specs.project.errors.fileGone' })
          return true
        }
        return reasonOf(error) === 'parity_run_exists'
      },
    )

  if (asked) {
    return (
      <SettingsDialog
        key="replace"
        name="runs-replace"
        title={t('specs.parityRuns.import.replaceTitle')}
        description={<p>{t('specs.parityRuns.import.replaceText', { day: dayWords(day) })}</p>}
        busy={busy}
        onClose={() => setAsked(false)}
        actions={
          <>
            <SecondaryButton onClick={() => setAsked(false)} disabled={busy} data-runs-replace="no">{t('specs.parityRuns.import.replaceBack')}</SecondaryButton>
            <PrimaryButton onClick={() => void send(true)} disabled={busy} aria-disabled={busy} data-runs-replace="yes">{busy ? t('specs.parityRuns.import.sending') : t('specs.parityRuns.import.replace')}</PrimaryButton>
          </>
        }
      />
    )
  }
  return (
    <SettingsDialog
      key="import"
      name="runs-import"
      title={t('specs.parityRuns.import.title')}
      description={<p>{t('specs.parityRuns.import.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (wrong) return focusOn(`${id}-${wrong}`)
        void send(false)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-runs-save="">{busy ? t('specs.parityRuns.import.sending') : t('specs.parityRuns.import.send')}</PrimaryButton>
        </>
      }
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field id={`${id}-day`} label={t('specs.parityRuns.import.day')} hint={t('specs.parityRuns.import.dayHint')} fault={shown('day')}>
          <input id={`${id}-day`} type="date" min="2000-01-01" max={dayOf(now)} className={SPECS_FIELD} value={day} disabled={busy} onChange={(event) => setDay(event.target.value)} aria-invalid={shown('day') ? true : undefined} aria-describedby={describedBy(`${id}-day`, true, shown('day') !== null)} data-runs-day="" />
        </Field>
        <Field id={`${id}-cases`} label={t('specs.parityRuns.import.cases')} hint={t('specs.parityRuns.import.casesHint')} fault={shown('cases')}>
          <input id={`${id}-cases`} {...numberField(cases, setCases, { isWhole: true, most: PARITY_RUN_LIMITS.cases })} className={SPECS_FIELD} disabled={busy} aria-invalid={shown('cases') ? true : undefined} aria-describedby={describedBy(`${id}-cases`, true, shown('cases') !== null)} data-runs-cases="" />
        </Field>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-label-sm font-medium">{t('specs.parityRuns.import.file')}</p>
        <p id={`${id}-file-hint`} className="text-label-sm text-foreground/70">{t('specs.parityRuns.import.fileHint', { max: formatNumber(PARITY_RUN_LIMITS.rows) })}</p>
        <pre className="max-w-full overflow-x-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-label-sm" tabIndex={0} role="region" aria-label={t('specs.parityRuns.import.example')}>{EXAMPLE}</pre>
        <input
          ref={input}
          type="file"
          accept={`${TABLE_ACCEPT},.json,application/json`}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (!picked) return
            setFile(picked)
            setProblem(null)
            void startOf(picked).then(
              (text) => {
                const mark = decimalMark(text)
                setDecimal((now) => (now.by === 'person' ? now : mark ? { mark, by: 'read' } : { mark: 'point', by: 'nobody' }))
              },
              // the upload says that the file is gone
              () => {},
            )
          }}
          data-runs-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton id={`${id}-file`} className="gap-2" onClick={() => input.current?.click()} disabled={busy} aria-describedby={describedBy(`${id}-file`, true, shown('file') !== null)} data-runs-choose=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t(file ? 'specs.parityRuns.import.chooseOther' : 'specs.parityRuns.import.choose')}</SecondaryButton>
          <span className="min-w-0 text-label-sm wrap-anywhere" aria-live="polite" data-runs-chosen="">{file ? t('specs.parityRuns.import.chosen', { name: file.name, size: formatBytes(file.size) }) : ''}</span>
        </div>
        {shown('file') && <p id={`${id}-file-fault`} className={FAULT}>{shown('file')}</p>}
      </div>
      <Field id={`${id}-decimal`} label={t('specs.parityRuns.import.decimal')} {...(decimal.by === 'read' ? { hint: t('specs.parityRuns.import.decimalRead') } : {})}>
        <select id={`${id}-decimal`} className={SPECS_FIELD} value={decimal.mark} disabled={busy} onChange={(event) => setDecimal({ mark: event.target.value as 'point' | 'comma', by: 'person' })} aria-describedby={describedBy(`${id}-decimal`, decimal.by === 'read', false)} data-runs-decimal="">
          <option value="point">{t('specs.parityRuns.import.point')}</option>
          <option value="comma">{t('specs.parityRuns.import.comma')}</option>
        </select>
      </Field>
      <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.import.keep', { count: PARITY_RUN_LIMITS.keepDays })}</p>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
// ---- a rule ----

/** The item of the parity list something belongs to: words find it, and a list names what fits. */
function ItemField({ id, client, params, value, disabled, onChange }: { id: string; client: SpecsClient; params: RunsParams; value: RuleForm['item']; disabled: boolean; onChange(item: RuleForm['item']): void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  /** `isPart`: one of the two questions was not answered, so there can be more, or one after all. `isMore`: these are only the first. */
  const [found, setFound] = useState<{ items: ReadonlyArray<{ id: string; name: string }>; isPart: boolean; isMore: boolean } | null>(null)
  const nameOf = (i: ParityItem) => {
    const lead = i.old ?? i.new[0]
    return lead ? [lead.name, lead.ref ?? lead.text?.slice(0, 80)].filter(Boolean).join(': ') : i.id
  }
  const words = q.trim()
  useEffect(() => {
    if (words === '') return setFound(null)
    let open = true
    const wait = setTimeout(async () => {
      const lists = await Promise.all(
        (['feature', 'rule'] as const).map((level) => client.call('specs.parity.items', { params, query: { level, q: words, limit: 10 } }).catch(() => null)),
      )
      const items = lists.flatMap((l) => l?.items ?? [])
      if (open) setFound({ items: items.map((i) => ({ id: i.id, name: nameOf(i).slice(0, 200) })), isPart: lists.includes(null), isMore: lists.some((l) => l !== null && l.nextCursor !== null) })
    }, 300)
    return () => {
      open = false
      clearTimeout(wait)
    }
  }, [client, params, words])
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t('specs.parityRuns.rule.item')}</label>
      {value ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          <span className="min-w-0 wrap-anywhere" data-runs-item={value.id}>{value.name}</span>
          <SecondaryButton id={id} className="h-8 px-2" onClick={() => onChange(null)} disabled={disabled}>{t('specs.parityRuns.rule.itemRemove')}</SecondaryButton>
        </div>
      ) : (
        <>
          <input id={id} type="search" className={SPECS_FIELD} value={q} maxLength={200} disabled={disabled} placeholder={t('specs.parityRuns.rule.itemSearch')} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-runs-item-search="" />
          <p role="status" className="empty:hidden text-label-sm text-foreground/70">
            {found && [
              found.isMore ? t(FOUND_MORE, { count: found.items.length }) : found.items.length > 0 ? t('specs.parityRuns.rule.itemFound', { count: found.items.length, formatted: formatNumber(found.items.length) }) : found.isPart ? null : t('specs.parityRuns.rule.itemNone'),
              found.isPart ? t(found.items.length > 0 ? 'specs.project.notRead.searchPart' : 'specs.project.notRead.search') : null,
            ].filter(Boolean).join(' ')}
          </p>
          {found && found.items.length > 0 && (
            <ul className="flex max-h-48 min-w-0 flex-col overflow-y-auto rounded-md border border-border" data-runs-items={found.items.length}>
              {found.items.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    className="w-full px-3 py-2 text-left text-label-sm wrap-anywhere hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                    onClick={() => {
                      onChange(i)
                      setQ('')
                      // the field that had the focus is gone; the button that takes the item away again has its id
                      requestAnimationFrame(() => focusOn(id))
                    }}
                  >
                    {i.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

/** The fields of an expected difference: the field, when it holds, for which groups, why, for which item and until when. */
function RuleFields({ id, client, params, form, faults, busy, fixed, autoFocus = false, onChange }: { id: string; client: SpecsClient; params: RunsParams; form: RuleForm; faults: Partial<Record<RuleField, Fault>>; busy: boolean; /** The field cannot be changed. */ fixed: boolean; autoFocus?: boolean; onChange(change: Partial<RuleForm>): void }) {
  const { t } = useTranslation()
  const fault = (f: RuleField) => (faults[f] ? t(faults[f].key, faults[f].values) : null)
  const props = (f: RuleField, hint: boolean) => ({ id: `${id}-${f}`, disabled: busy, 'aria-invalid': faults[f] ? (true as const) : undefined, 'aria-describedby': describedBy(`${id}-${f}`, hint, faults[f] !== undefined), 'data-runs-rule': f })
  const set = (f: keyof RuleForm) => (event: { target: { value: string } }) => onChange({ [f]: event.target.value })
  return (
    <>
      <Field id={`${id}-field`} label={t('specs.parityRuns.rule.field')} hint={fixed ? undefined : t('specs.parityRuns.rule.fieldHint')} fault={fault('field')}>
        <input {...props('field', !fixed)} autoFocus={autoFocus} className={SPECS_FIELD} value={form.field} disabled={busy || fixed} onChange={set('field')} />
      </Field>
      <Field id={`${id}-kind`} label={t('specs.parityRuns.rule.when')}>
        <select id={`${id}-kind`} className={SPECS_FIELD} value={form.kind} disabled={busy} onChange={(event) => onChange({ kind: event.target.value as WhenKind })} data-runs-rule="kind">
          {WHEN_KINDS.map((k) => <option key={k} value={k}>{t(WHEN_KEYS[k])}</option>)}
        </select>
      </Field>
      {form.kind === 'values' && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {(['old', 'new'] as const).map((side) => (
            <div key={side} role="group" aria-label={t(side === 'old' ? 'specs.parityRuns.rule.old' : 'specs.parityRuns.rule.new')} className="flex min-w-0 flex-col gap-1.5">
              <Field id={`${id}-${side}`} label={t(side === 'old' ? 'specs.parityRuns.rule.old' : 'specs.parityRuns.rule.new')} hint={t('specs.parityRuns.rule.valuesHint')} fault={fault(side)}>
                <textarea {...props(side, true)} rows={2} className={AREA} value={form[side]} onChange={set(side)} />
              </Field>
              <label className="flex items-center gap-2 text-label-sm">
                <input type="checkbox" className="size-4 shrink-0" checked={form[`${side}None`]} disabled={busy} onChange={(event) => onChange({ [`${side}None`]: event.target.checked })} data-runs-rule={`${side}None`} />
                {t('specs.parityRuns.rule.orNone')}
              </label>
            </div>
          ))}
        </div>
      )}
      {form.kind === 'rounded' && (
        <Field id={`${id}-places`} label={t('specs.parityRuns.rule.places')} fault={fault('places')}>
          <input {...props('places', false)} {...numberField(form.places, (places) => onChange({ places }), { isWhole: true, most: 6 })} className={SPECS_FIELD} />
        </Field>
      )}
      {hasAmount(form.kind) && (
        <Field id={`${id}-amount`} label={t('specs.parityRuns.rule.amount')} fault={fault('amount')}>
          <input {...props('amount', false)} {...numberField(form.amount, (amount) => onChange({ amount }))} className={SPECS_FIELD} />
        </Field>
      )}
      <Field id={`${id}-groups`} label={t('specs.parityRuns.rule.groups')} hint={t('specs.parityRuns.rule.groupsHint')} fault={fault('groups')}>
        <textarea {...props('groups', true)} rows={2} className={AREA} value={form.groups} onChange={set('groups')} />
      </Field>
      <Field id={`${id}-reason`} label={t('specs.parityRuns.rule.reason')} hint={t('specs.parityRuns.rule.reasonHint')} fault={fault('reason')}>
        <textarea {...props('reason', true)} rows={2} className={AREA} value={form.reason} onChange={set('reason')} />
      </Field>
      <ItemField id={`${id}-item`} client={client} params={params} value={form.item} disabled={busy} onChange={(item) => onChange({ item })} />
      <Field id={`${id}-until`} label={t('specs.parityRuns.rule.until')} hint={t('specs.parityRuns.rule.untilHint')}>
        <input id={`${id}-until`} type="date" min="2000-01-01" max="2099-12-31" className={SPECS_FIELD} value={form.until} disabled={busy} onChange={set('until')} aria-describedby={describedBy(`${id}-until`, true, false)} data-runs-rule="until" />
      </Field>
    </>
  )
}
/** The first field of the form with a fault gets the focus. */
const focusFault = (id: string, faults: Partial<Record<RuleField, Fault>>) => {
  const [first] = Object.keys(faults)
  if (first) focusOn(`${id}-${first}`)
  return first !== undefined
}

/** A rule as its form sends it. */
const ruleFields = (rule: RunRule) => {
  const { field: _field, ...rest } = readRule(ruleForm({ ...rule, item: rule.item && { id: rule.item.id, name: '' } })).rule
  return rest
}

export function RuleDialog({ client, params, rule, onClose, onStale, onSaved }: DialogProps & { rule?: RunRule; onSaved(runs: ParityRuns): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const keyOf = useRequestKey()
  const [opened] = useState(rule)
  const versionOf = useEditVersion(rule, ruleFields)
  const [form, setForm] = useState(() => ruleForm(rule ? { ...rule, item: rule.item && { id: rule.item.id, name: rule.item.name ?? t('specs.parityRuns.rule.itemHidden') } } : {}))
  const [touched, setTouched] = useState(false)
  const { rule: said, faults } = readRule(form)
  return (
    <SettingsDialog
      name="runs-rule"
      title={t(rule ? 'specs.parityRuns.rule.changeTitle' : 'specs.parityRuns.rule.addTitle')}
      description={<p>{t(rule ? 'specs.parityRuns.rule.changeIntro' : 'specs.parityRuns.rule.addIntro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (focusFault(id, faults)) return
        void run(async () => {
          if (!rule || !opened) return onSaved(await client.call('specs.parityRuns.addRule', { params, body: said }, { idempotencyKey: keyOf(said) }))
          const { field: _field, ...now } = said
          const body = withTheirs(ruleFields(opened), ruleFields(rule), now)
          onSaved(await client.call('specs.parityRuns.changeRule', { params: { ...params, ruleId: rule.id }, body: { version: versionOf(opened, rule, body), ...body } }))
        })
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(rule ? 'specs.parity.form.save' : 'specs.parityRuns.rule.add')} />}
    >
      <RuleFields id={id} client={client} params={params} form={form} faults={touched ? faults : {}} busy={busy} fixed={rule !== undefined} autoFocus={!rule} onChange={(change) => setForm((now) => ({ ...now, ...change }))} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- a decision ----

/** What the chosen kinds of differences are: expected, a bug of the new system, a mistake of the old one, or not known yet. */
export function DecideDialog({ client, params, groups: opened, now, mayFile, mayName, itemName, onClose, onStale, onDecided }: DialogProps & { /** As they were when the form was opened. */ groups: readonly RunGroup[]; /** What the page knows of them now. */ now: readonly RunGroup[]; mayFile: boolean; /** Reads the old system's project, whose open points can be named. */ mayName: boolean; /** The name of an item the agent named. */ itemName: string | null; onDecided(answer: DecidedRunGroups, state: Decision): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run, setProblem } = useSave(onStale)
  const keyOf = useRequestKey()
  // what the page read again while the form is open changes the versions that are sent, not what the person sees and wrote
  const pairs = opened.map((g) => ({ g, is: now.find((x) => x.id === g.id) }))
  // a kind that is in no list any more is an expected one, and keeps that
  const there = pairs.flatMap(({ is }) => (is ? [is] : []))
  const meanwhile = pairs.filter(({ g, is }) => is?.state !== g.state)
  const one = opened.length === 1 ? opened[0]! : null
  const sameField = opened.every((g) => g.field === opened[0]!.field)
  const suggestion = one?.suggestion ?? null
  const choices = DECISIONS.filter((d) => (d !== 'expected' || sameField) && (d !== 'new_wrong' || mayFile))
  const [state, setState] = useState<Decision | null>(null)
  const [form, setForm] = useState(() =>
    ruleForm({
      field: opened[0]!.field,
      ...ruleOver(opened),
      ...(suggestion?.state === 'expected' ? { reason: suggestion.reason, item: suggestion.itemId ? { id: suggestion.itemId, name: itemName ?? t('specs.parityRuns.rule.itemHidden') } : null } : {}),
    }),
  )
  const [note, setNote] = useState(suggestion && suggestion.state !== 'expected' ? suggestion.reason : '')
  const [bugOf, setBugOf] = useState<'new' | 'known'>('new')
  const [draft] = useState(() => bugDraft(opened, t))
  const [title, setTitle] = useState(draft.title)
  const [description, setDescription] = useState(draft.description)
  const [number, setNumber] = useState('')
  const [point, setPoint] = useState('')
  const [touched, setTouched] = useState(false)
  const { rule, faults: ruleFaults } = readRule(form)
  const bugNumber = /^(?:bug-)?([1-9]\d{0,8})$/i.exec(number.trim())?.[1]
  const pointNumber = /^(?:op-)?([1-9]\d{0,8})$/i.exec(point.trim())?.[1]
  const long = (text: string, max: number) => (text.trim().length > max ? t('specs.parityRuns.rule.tooLong', { max: formatNumber(max) }) : null)
  const faults: Record<string, string | null> = {
    state: state === null ? t('specs.parityRuns.decide.missing') : null,
    ...(state === 'new_wrong' && bugOf === 'new' ? { title: title.trim() === '' ? t('specs.parityRuns.bug.titleMissing') : long(title, TEST_BUG_LIMITS.titleChars), description: description.trim() === '' ? t('specs.parityRuns.bug.descriptionMissing') : long(description, TEST_BUG_LIMITS.descriptionChars) } : {}),
    ...(state === 'new_wrong' && bugOf === 'known' ? { number: bugNumber ? null : t('specs.parityRuns.bug.numberWrong') } : {}),
    ...(state === 'old_wrong' || state === 'unknown' ? { note: note.trim() === '' ? t('specs.parityRuns.decide.noteMissing') : long(note, PARITY_RUN_LIMITS.reasonChars) } : {}),
    ...(state === 'old_wrong' ? { point: point.trim() === '' || pointNumber ? null : t('specs.parityRuns.point.numberWrong') } : {}),
  }
  const shown = (f: string) => (touched ? (faults[f] ?? null) : null)
  const targets = there.map((g) => ({ id: g.id, version: g.version }))

  function body(): DecideRunGroupsBody {
    if (state === 'expected') return { state, groups: targets, rule }
    if (state === 'new_wrong') return { state, groups: targets, bug: bugOf === 'known' ? { number: Number(bugNumber) } : { title: title.trim().replace(/\s+/g, ' '), description: description.trim() } }
    if (state === 'old_wrong') return { state, groups: targets, note: note.trim(), ...(pointNumber ? { point: Number(pointNumber) } : {}) }
    return { state: 'unknown', groups: targets, note: note.trim() }
  }
  return (
    <SettingsDialog
      name="runs-decide"
      title={one ? t('specs.parityRuns.decide.title') : t('specs.parityRuns.decide.titleMany', { count: opened.length, formatted: formatNumber(opened.length) })}
      description={
        <ul className="flex min-w-0 flex-col gap-1">
          {opened.slice(0, 5).map((g) => <li key={g.id} className="wrap-anywhere">{kindName(g, t)}</li>)}
          {opened.length > 5 && <li className="text-foreground/70">{t('specs.parityRuns.more', { count: opened.length - 5, formatted: formatNumber(opened.length - 5) })}</li>}
        </ul>
      }
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (state === null) return focusOn(`${id}-${choices[0]!}`)
        if (state === 'expected' && focusFault(`${id}-rule`, ruleFaults)) return
        const [wrong] = Object.keys(faults).filter((f) => faults[f] !== null)
        if (wrong) return focusOn(`${id}-${wrong}`)
        void run(async () => {
          const said = body()
          onDecided(await client.call('specs.parityRuns.decide', { params, body: said }, { idempotencyKey: keyOf(said) }), state)
        })
      }}
      actions={<Buttons busy={busy} disabled={there.length === 0} onClose={onClose} save={t('specs.parityRuns.decide.save')} />}
    >
      <div role="status" className="empty:hidden flex min-w-0 flex-col gap-1">
        {meanwhile.map(({ g, is }) => <p key={g.id} className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm wrap-anywhere" data-runs-meanwhile={is?.state ?? 'expected'}>{t('specs.parityRuns.decide.meanwhile', { name: kindName(g, t), state: t(STATE_KEYS[is?.state ?? 'expected']) })}</p>)}
      </div>
      {suggestion && (
        <div className="rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-runs-suggested={suggestion.state}>
          <p className="font-medium">{t('specs.parityRuns.suggestion.title', { state: t(STATE_KEYS[suggestion.state]) })}</p>
          <p className="wrap-anywhere">{suggestion.reason}</p>
          <p className="text-foreground/70">{t('specs.parityRuns.suggestion.check')}</p>
        </div>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={describedBy(`${id}-state`, false, shown('state') !== null)}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.parityRuns.decide.question')}</legend>
        {choices.map((d, n) => (
          <label key={d} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input id={`${id}-${d}`} type="radio" name={`${id}-state`} className="mt-0.5 size-4 shrink-0" autoFocus={n === 0} checked={state === d} disabled={busy} onChange={() => (setState(d), setProblem(null))} data-runs-decision={d} />
            <span className="min-w-0">
              <span className="block font-medium">{t(STATE_KEYS[d])}</span>
              <span className="block text-foreground/70">{t(DECISION_HINT_KEYS[d])}</span>
            </span>
          </label>
        ))}
        {!sameField && <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.decide.manyFields')}</p>}
        {!mayFile && <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.decide.noBugs')}</p>}
        {shown('state') && <p id={`${id}-state-fault`} className={FAULT}>{shown('state')}</p>}
      </fieldset>
      <div role="status" className="empty:hidden text-label-sm" data-runs-wide="">{knownFromNow(opened, state, t)}</div>
      {state === 'expected' && <RuleFields id={`${id}-rule`} client={client} params={params} form={form} faults={touched ? ruleFaults : {}} busy={busy} fixed onChange={(change) => setForm((was) => ({ ...was, ...change }))} />}
      {state === 'new_wrong' && (
        <>
          <Field id={`${id}-bugOf`} label={t('specs.parityRuns.bug.which')}>
            <select id={`${id}-bugOf`} className={SPECS_FIELD} value={bugOf} disabled={busy} onChange={(event) => (setBugOf(event.target.value as 'new' | 'known'), setProblem(null))} data-runs-bug="of">
              <option value="new">{t('specs.parityRuns.bug.new')}</option>
              <option value="known">{t('specs.parityRuns.bug.known')}</option>
            </select>
          </Field>
          {bugOf === 'known' ? (
            <Field id={`${id}-number`} label={t('specs.parityRuns.bug.number')} fault={shown('number')}>
              <input id={`${id}-number`} className={SPECS_FIELD} value={number} disabled={busy} placeholder={t('specs.parityRuns.bug.example')} onChange={(event) => (setNumber(event.target.value), setProblem(null))} aria-invalid={shown('number') ? true : undefined} aria-describedby={describedBy(`${id}-number`, false, shown('number') !== null)} data-runs-bug="number" />
            </Field>
          ) : (
            <>
              <Field id={`${id}-title`} label={t('specs.parityRuns.bug.title')} fault={shown('title')}>
                <input id={`${id}-title`} className={SPECS_FIELD} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} aria-invalid={shown('title') ? true : undefined} aria-describedby={describedBy(`${id}-title`, false, shown('title') !== null)} data-runs-bug="title" />
              </Field>
              <Field id={`${id}-description`} label={t('specs.parityRuns.bug.description')} fault={shown('description')}>
                <textarea id={`${id}-description`} rows={5} className={AREA} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} aria-invalid={shown('description') ? true : undefined} aria-describedby={describedBy(`${id}-description`, false, shown('description') !== null)} data-runs-bug="description" />
              </Field>
            </>
          )}
        </>
      )}
      {(state === 'old_wrong' || state === 'unknown') && (
        <Field id={`${id}-note`} label={t(state === 'old_wrong' ? 'specs.parityRuns.decide.oldNote' : 'specs.parityRuns.decide.unknownNote')} fault={shown('note')}>
          <textarea id={`${id}-note`} rows={3} className={AREA} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} aria-invalid={shown('note') ? true : undefined} aria-describedby={describedBy(`${id}-note`, false, shown('note') !== null)} data-runs-note="" />
        </Field>
      )}
      {state === 'old_wrong' && mayName && (
        <Field id={`${id}-point`} label={t('specs.parityRuns.point.number')} hint={t('specs.parityRuns.point.hint')} fault={shown('point')}>
          <input id={`${id}-point`} className={SPECS_FIELD} value={point} disabled={busy} placeholder={t('specs.parityRuns.point.example')} onChange={(event) => (setPoint(event.target.value), setProblem(null))} aria-invalid={shown('point') ? true : undefined} aria-describedby={describedBy(`${id}-point`, true, shown('point') !== null)} data-runs-point="" />
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- the rows ----

/** The differences behind a kind, or all of a run: the keys of the cases, and both values. */
export function RowsDialog({ client, params, runId, of, title, onClose }: Omit<DialogProps, 'onStale'> & { runId: string; of?: string; title: ReactNode }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState<{ items: ParityRunRow[]; next: number | null; kept: boolean } | null>(null)
  const { busy, problem, run } = useSave(() => {})
  const load = (after: number | null) =>
    run(async () => {
      const page = await client.call('specs.parityRuns.rows', { params: { ...params, runId }, query: { ...(of ? { of } : {}), ...(after === null ? {} : { after }) } })
      setRows((now) => ({ items: [...(after === null ? [] : (now?.items ?? [])), ...page.items], next: page.next, kept: page.kept }))
    })
  useEffect(() => {
    void load(null)
    // once, when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const none = <span className="text-foreground/70">{t('specs.parityRuns.noValue')}</span>
  const cell = 'px-3 py-1.5 align-top wrap-anywhere'
  return (
    <SettingsDialog name="runs-rows" title={title} wide="xl" scrollBody onClose={onClose} actions={<SecondaryButton onClick={onClose} autoFocus>{t('specs.parityRuns.rows.close')}</SecondaryButton>}>
      {!rows && !problem && <SkeletonRows rows={4} label={t('specs.parityRuns.rows.loading')} />}
      {rows && !rows.kept && <p className="text-label-sm" data-runs-rows-gone="">{t('specs.parityRuns.rows.gone', { count: PARITY_RUN_LIMITS.keepDays })}</p>}
      {rows?.kept && rows.items.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.rows.none')}</p>}
      {rows && rows.items.length > 0 && (
        <div className="min-w-0 overflow-x-auto rounded-md border border-border" tabIndex={0} role="region" aria-label={t('specs.parityRuns.rows.label')}>
          <table className="w-full border-collapse text-left text-label-sm" data-runs-rows={rows.items.length}>
            <thead>
              <tr className="border-b border-border text-foreground/70">
                {[t('specs.parityRuns.rows.case'), t('specs.parityRuns.rows.field'), t('specs.parityRuns.rows.old'), t('specs.parityRuns.rows.new'), t('specs.parityRuns.rows.group')].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.items.map((r) => (
                <tr key={r.n} className="border-b border-border last:border-b-0">
                  <th scope="row" className={`${cell} font-mono font-normal`}>{r.case}</th>
                  <td className={cell}>{r.field}</td>
                  <td className={cell}>{r.old ?? none}</td>
                  <td className={cell}>{r.new ?? none}</td>
                  <td className={cell}>{r.group ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SpecsProblemNotice problem={problem} onRetry={() => void load(rows?.next ?? null)} />
      {rows?.next != null && <SecondaryButton onClick={() => void load(rows.next)} disabled={busy} aria-disabled={busy} data-runs-rows-more="">{t(busy ? 'specs.parityRuns.rows.loading' : 'specs.parityRuns.rows.more')}</SecondaryButton>}
    </SettingsDialog>
  )
}

// ---- the goal, and what goes away ----

export function GoalDialog({ client, params, goal, onClose, onStale, onSaved }: DialogProps & { goal: number; onSaved(runs: ParityRuns): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const [text, setText] = useState(String(goal))
  const [touched, setTouched] = useState(false)
  const count = wholeWithin(text, 1, PARITY_RUN_LIMITS.goal)
  const fault = count !== null ? null : t('specs.parityRuns.goal.wrong', { max: PARITY_RUN_LIMITS.goal })
  return (
    <SettingsDialog
      name="runs-goal"
      title={t('specs.parityRuns.goal.title')}
      description={<p>{t('specs.parityRuns.goal.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (count === null) return focusOn(`${id}-goal`)
        void run(async () => onSaved(await client.call('specs.parityRuns.setGoal', { params, body: { goal: count } })))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.parity.form.save')} />}
    >
      <Field id={`${id}-goal`} label={t('specs.parityRuns.goal.label')} fault={touched ? fault : null}>
        <input id={`${id}-goal`} {...numberField(text, setText, { isWhole: true, least: 1, most: PARITY_RUN_LIMITS.goal })} autoFocus className={SPECS_FIELD} disabled={busy} aria-invalid={touched && fault ? true : undefined} aria-describedby={describedBy(`${id}-goal`, false, touched && fault !== null)} data-runs-goal="" />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export type Gone = { kind: 'run'; run: ParityRun } | { kind: 'rule'; rule: RunRule }
/** Asks before a run or a rule goes, and says what goes with it. */
export function DeleteDialog({ client, params, what, onClose, onStale, onSaved }: DialogProps & { what: Gone; onSaved(runs: ParityRuns): void }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const { busy, problem, run } = useSave(onStale)
  return (
    <SettingsDialog
      name="runs-delete"
      title={what.kind === 'run' ? t('specs.parityRuns.delete.runTitle', { day: day(what.run.day) }) : t('specs.parityRuns.delete.ruleTitle', { field: what.rule.field })}
      description={<p>{t(what.kind === 'run' ? 'specs.parityRuns.delete.runText' : 'specs.parityRuns.delete.ruleText')}</p>}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton
            disabled={busy}
            aria-disabled={busy}
            onClick={() =>
              void run(async () => {
                const now = await unlessGone(what.kind === 'run' ? client.call('specs.parityRuns.delete', { params: { ...params, runId: what.run.id } }) : client.call('specs.parityRuns.deleteRule', { params: { ...params, ruleId: what.rule.id } }))
                if (now) return onSaved(now)
                onStale()
                onClose()
              })
            }
            data-runs-delete={what.kind}
          >
            {t(busy ? 'specs.parityRuns.delete.busy' : 'specs.parityRuns.delete.confirm')}
          </DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
