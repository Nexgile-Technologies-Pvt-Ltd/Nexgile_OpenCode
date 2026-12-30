/**
 * The dialogs that change what holds in a unit (ORG-3, docs/agents/units.md#rules-from-above): one for each row of the table. Each sends the whole
 * set that the person writes, with one part of it changed, and names the set that they saw.
 */
import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { CONTENT_PLACES, CONTENT_SHAPES } from '@nexgile/agent-spec/content'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_UNIT_RULE_LIMITS as L, type StudioUnitConnections, type StudioUnitContent, type StudioUnitRuleField, type StudioUnitRules, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { holdsWords } from '../../shell/find-words'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { FIELD, LABEL, useStep, WordsField } from '../release/parts'
import { Refused } from './parts'
import { onlyOf, nextContent, ruleProblem, type RuleRow, rulesFor, setOf } from './rules-words'
import { placeOf } from './store'
import { amountOf, dollars } from './unit-words'

export interface RuleDialogProps {
  client: StudioClient
  orgId: string
  orgName: string
  now: StudioUnitRules
  onClose(): void
  onDone(next: StudioUnitRules): void
  onRefused(): void
}

interface FrameProps extends RuleDialogProps {
  field: StudioUnitRuleField
  /** What the person wants, or null when something is wrong with it: then the dialog has said so. */
  part(): Partial<StudioUnitRuleSet> | null
  children: ReactNode
  wide?: true | 'lg'
}

/** The place of a set of rules, as a person calls it. */
export const placeName = ({ unit }: Pick<StudioUnitRules, 'unit'>, orgName: string): string => written(unit?.name ?? orgName)

function Frame({ client, orgId, orgName, now, field, part, children, wide = 'lg', onClose, onDone, onRefused }: FrameProps) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(onRefused, ruleProblem)
  const { rules, number } = setOf(now)
  const name = placeName(now, orgName)
  const [why, setWhy] = useState('')
  return (
    <SettingsDialog
      name={`studio-unit-rule-${field}`} title={t(`studio.unit.rule.title.${field}`, { name })} description={<p>{t(now.unit ? 'studio.unit.rule.below' : 'studio.unit.rule.everywhere', { name })}</p>} wide={wide} busy={busy !== null} onClose={onClose}
      onSubmit={() => {
        const changed = part()
        if (!changed) return
        void run('rule', async () => onDone(await client.call('studio.units.setRules', { params: { orgId, place: placeOf(now.unit?.id ?? null) }, body: { rules: { ...rules, ...changed }, was: number, ...(why.trim() && { reason: why.trim() }) } })))
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-rule-save="">{t('studio.unit.save')}</PrimaryButton></>}
    >
      {children}
      <WordsField name="unit-why" label={t('studio.unit.rule.why')} hint={t('studio.unit.rule.whyHint')} value={why} maxLength={L.reason} disabled={busy !== null} onChange={setWhy} />
      <Refused error={error} problemOf={ruleProblem} />
    </SettingsDialog>
  )
}

/** One of a few, each with what it means. */
function Choice<T extends string>({ legend, choices, value, onChange }: { legend: string; choices: ReadonlyArray<{ value: T; text: string; more?: string }>; value: T; onChange(next: T): void }) {
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className={`${LABEL} mb-1.5`}>{legend}</legend>
      {choices.map((one) => (
        <label key={one.value} className="flex min-h-10 min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent" data-rule-choice={one.value}>
          <input type="radio" name={`${id}-choice`} value={one.value} checked={value === one.value} onChange={() => onChange(one.value)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
          <span className="min-w-0 wrap-anywhere">{one.text}{one.more && <span className="block text-secondary">{one.more}</span>}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Ticks in a list with a search. */
function Ticks({ label, all, ticked, onChange, isMissing }: { label: string; all: ReadonlyArray<{ id: string; name: string; more?: string }>; ticked: ReadonlySet<string>; onChange(next: ReadonlySet<string>): void; isMissing: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const shown = words.trim() === '' ? all : all.filter(({ name, more = '' }) => holdsWords(words, name, more))
  const toggle = (one: string) => {
    const next = new Set(ticked)
    if (!next.delete(one)) next.add(one)
    onChange(next)
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={isMissing ? `${id}-missing` : undefined}>
      <legend className={`${LABEL} mb-1.5`}>{label}</legend>
      {all.length > 10 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <label htmlFor={`${id}-find`} className="text-label-sm">{t('studio.access.findHere')}</label>
          <input id={`${id}-find`} type="search" dir="auto" maxLength={200} value={words} onChange={(event) => setWords(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className={`${FIELD} h-9 min-w-0 flex-1 basis-40 text-label-sm`} data-rule-find="" />
        </div>
      )}
      <p role="status" className="text-label-sm text-secondary">{t('studio.unit.rule.ticked', { count: ticked.size, number: formatNumber(ticked.size), all: formatNumber(all.length) })}</p>
      <ul role="list" className="grid max-h-72 min-w-0 gap-x-4 overflow-y-auto rounded-lg border border-border p-2 sm:grid-cols-2" data-rule-ticks={all.length}>
        {shown.map((one) => (
          <li key={one.id} className="min-w-0">
            <label className="flex min-h-9 min-w-0 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11 max-md:items-center" data-rule-tick={one.id}>
              <input type="checkbox" checked={ticked.has(one.id)} onChange={() => toggle(one.id)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none max-md:mt-0" />
              <span className="min-w-0 wrap-anywhere">{one.name}</span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="px-2 py-1.5 text-label-sm text-secondary">{t('studio.unit.rule.foundNone')}</li>}
      </ul>
      {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive" data-rule-missing="">{isMissing}</p>}
    </fieldset>
  )
}

function ModelsDialog(props: RuleDialogProps) {
  const { t } = useTranslation()
  const { now } = props
  const above = now.above.models
  const { rules } = setOf(now)
  const [kind, setKind] = useState<'all' | 'only'>(rules.models ? 'only' : 'all')
  // what is not allowed above any more cannot be ticked, and goes with the next change
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(rules.models?.filter((model) => !above || above.includes(model))))
  const [typed, setTyped] = useState('')
  const [added, setAdded] = useState<readonly string[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const id = useId()
  const all = useMemo(() => [...new Set(above ?? [...now.modelsKnown, ...(rules.models ?? []), ...added])].toSorted((a, b) => (a < b ? -1 : 1)).map((name) => ({ id: name, name })), [above, now.modelsKnown, rules.models, added])
  const add = () => {
    const name = typed.trim()
    if (name === '') return
    if (/[\p{Cc}\p{Cf}\s]/u.test(name)) return setProblem(t('studio.unit.rule.models.spaces'))
    setAdded([...added, name])
    setTicked(new Set(ticked).add(name))
    setTyped('')
    setProblem(null)
  }
  return (
    <Frame
      {...props} field="models"
      part={() => {
        if (kind === 'all') return { models: null }
        // a name that was typed, and not added yet, is meant too
        const names = [...ticked, ...(typed.trim() && !above && !/[\p{Cc}\p{Cf}\s]/u.test(typed.trim()) ? [typed.trim()] : [])]
        if (names.length > 0 && names.length <= L.models) return { models: [...new Set(names)] }
        setProblem(names.length === 0 ? t('studio.unit.rule.models.missing') : t('studio.unit.rule.models.tooMany', { max: formatNumber(L.models) }))
        return null
      }}
    >
      <Choice legend={t('studio.unit.rule.models.legend')} value={kind} onChange={(next) => { setKind(next); setProblem(null) }} choices={[{ value: 'all', text: t(above ? 'studio.unit.rule.models.allAbove' : 'studio.unit.rule.models.all') }, { value: 'only', text: t('studio.unit.rule.models.only') }]} />
      {kind === 'only' && (
        <>
          {all.length > 0 && <Ticks label={t('studio.unit.rule.models.ticks')} all={all} ticked={ticked} onChange={(next) => { setTicked(next); setProblem(null) }} isMissing={problem} />}
          {!above && (
            <div className="flex min-w-0 flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 basis-60">
                <TextField
                  id={`${id}-model`} label={t('studio.unit.rule.models.add')} hint={t(now.modelsKnown.length > 0 ? 'studio.unit.rule.models.addHint' : 'studio.unit.rule.models.noneKnown')} value={typed} maxLength={L.model} autoComplete="off" spellCheck={false} error={all.length === 0 ? problem : null} className="w-full"
                  onChange={(event) => { setTyped(event.target.value); setProblem(null) }} enterKeyHint="done" onKeyDown={(event) => { if (event.key === 'Enter' && typed.trim() !== '') { event.preventDefault(); add() } }} data-rule-model=""
                />
              </div>
              <SecondaryButton onClick={add} className="h-9" data-rule-model-add="">{t('studio.access.add.button')}</SecondaryButton>
            </div>
          )}
        </>
      )}
    </Frame>
  )
}

function ConnectionsDialog(props: RuleDialogProps) {
  const { t } = useTranslation()
  const { now } = props
  const above = now.above.connections
  const { connections } = setOf(now).rules
  const [kind, setKind] = useState<'all' | 'not' | 'only'>(connections ? ('only' in connections ? 'only' : 'not') : 'all')
  const only = onlyOf(above)
  const all = useMemo(() => SUMMARIES.filter(({ id }) => (only ? only.includes(id) : !above.not.includes(id))).map(({ id, name, short }) => ({ id, name, more: short.en })), [only, above])
  const known = (ids: readonly string[]) => new Set(ids.filter((id) => all.some((one) => one.id === id)))
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => known(connections ? ('only' in connections ? connections.only : connections.not) : []))
  const [problem, setProblem] = useState<string | null>(null)
  const isAll = only === null && above.not.length === 0
  return (
    <Frame
      {...props} field="connections"
      part={() => {
        const ids = [...ticked]
        const next: StudioUnitConnections | null = kind === 'all' ? null : kind === 'only' ? { only: ids } : { not: ids }
        if (kind !== 'not' || ids.length > 0) return { connections: next }
        setProblem(t('studio.unit.rule.connections.missing'))
        return null
      }}
    >
      <Choice
        legend={t('studio.unit.rule.connections.legend')} value={kind}
        // the ticks mean the opposite now
        onChange={(next) => { if (next !== 'all' && kind !== 'all' && next !== kind) setTicked(new Set()); setKind(next); setProblem(null) }}
        choices={[{ value: 'all', text: t(isAll ? 'studio.unit.rule.connections.all' : 'studio.unit.rule.connections.allAbove') }, { value: 'not', text: t('studio.unit.rule.connections.not') }, { value: 'only', text: t('studio.unit.rule.connections.only') }]}
      />
      {kind !== 'all' && <Ticks label={t(kind === 'not' ? 'studio.unit.rule.connections.ticksNot' : 'studio.unit.rule.connections.ticksOnly')} all={all} ticked={ticked} onChange={(next) => { setTicked(next); setProblem(null) }} isMissing={problem} />}
      {kind === 'only' && ticked.size === 0 && <p className="text-label-sm" data-rule-nothing="">{t('studio.unit.rule.connections.nothing')}</p>}
    </Frame>
  )
}

function BudgetDialog(props: RuleDialogProps) {
  const { t } = useTranslation()
  const { now, orgName } = props
  const { monthUsd } = setOf(now).rules
  const [typed, setTyped] = useState(monthUsd === null ? '' : dollars(monthUsd))
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const amount = amountOf(typed)
  const { budget } = now.above
  const used = Number(now.costUsd)
  return (
    <Frame
      {...props} field="monthUsd" wide={true}
      part={() => {
        if (typed.trim() === '') return { monthUsd: null }
        const wrong = amount === null ? t('studio.unit.rule.budget.wrong') : budget && Number(amount) > Number(budget.monthUsd) ? t('studio.unit.refused.looser.budget', { most: dollars(budget.monthUsd) }) : null
        if (wrong === null) return { monthUsd: amount }
        setProblem(wrong)
        field.current?.focus()
        return null
      }}
    >
      <TextField
        ref={field} id={`${id}-usd`} label={t('studio.unit.rule.budget.label')} value={typed} inputMode="decimal" autoComplete="off" autoFocus maxLength={20} error={problem} onChange={(event) => { setTyped(event.target.value); setProblem(null) }} data-rule-budget=""
        hint={budget ? t('studio.unit.rule.budget.hintAbove', { amount: dollars(budget.monthUsd), name: written(budget.of?.name ?? orgName) }) : t('studio.unit.rule.budget.hint')}
      />
      <p className="text-label-sm" data-rule-used={now.costUsd}>{t('studio.unit.rule.budget.used', { amount: dollars(now.costUsd) })}{now.isCostPartly && ` ${t('studio.unit.tile.partly')}`}</p>
      <SaidHere>{amount !== null && Number(amount) <= used && <p className="rounded-lg border border-[color:var(--info-solid)] bg-sunken px-3 py-2 text-label-sm" data-rule-used-up="">{t('studio.unit.rule.budget.usedUp')}</p>}</SaidHere>
      <p className="text-label-sm text-secondary">{t('studio.unit.rule.budget.how')}</p>
    </Frame>
  )
}

function ApproverDialog(props: RuleDialogProps) {
  const { t } = useTranslation()
  const { now, orgName } = props
  const [kind, setKind] = useState<'anybody' | 'unit'>(setOf(now).rules.approverOfUnit ? 'unit' : 'anybody')
  const name = placeName(now, orgName)
  const { approverOf } = now.above
  const people = (count: number) => (count === 0 ? t('studio.unit.rule.approver.nobody') : t('studio.unit.rule.approver.people', { count, number: formatNumber(count) }))
  const count = kind === 'unit' ? now.approvers.ofUnit : now.approvers.now
  return (
    <Frame {...props} field="approverOfUnit" part={() => ({ approverOfUnit: kind === 'unit' })}>
      <Choice<'anybody' | 'unit'>
        legend={t('studio.unit.rule.approver.legend')} value={kind} onChange={setKind}
        choices={[{ value: 'anybody', text: approverOf ? t('studio.unit.rule.approver.of', { name: written(approverOf.name) }) : t('studio.unit.rule.approver.anybodyLong') }, { value: 'unit', text: t('studio.unit.rule.approver.ofLong', { name }), more: people(now.approvers.ofUnit) }]}
      />
      <SaidHere>{count === 0 && <p className="rounded-lg border border-[color:var(--info-solid)] bg-sunken px-3 py-2 text-label-sm" data-rule-no-approver="">{t('studio.unit.rule.approver.stuck')}</p>}</SaidHere>
      <p className="text-label-sm text-secondary">{t('studio.unit.rule.approver.how')}</p>
    </Frame>
  )
}

const SMALL = `${FIELD} h-9 w-full text-label-sm`

function ContentDialog(props: RuleDialogProps) {
  const { t } = useTranslation()
  const { above } = props.now
  const [lines, setLines] = useState<readonly StudioUnitContent[]>(setOf(props.now).rules.content)
  const [problem, setProblem] = useState<number | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const change = (at: number, more: Partial<StudioUnitContent>) => {
    setProblem(null)
    setLines(lines.map((line, index) => {
      if (index !== at) return line
      const next = { ...line, ...more }
      const rules = rulesFor(above.content, next.kind, next.place)
      return rules.includes(next.rule) ? next : { ...next, rule: rules[0]! }
    }))
  }
  const twice = useCallback(() => lines.findIndex((line, index) => lines.some((other, before) => before < index && other.kind === line.kind && other.place === line.place)), [lines])
  const add = nextContent(lines, above.content)
  return (
    <Frame
      {...props} field="content"
      part={() => {
        const at = twice()
        if (at === -1) return { content: [...lines] }
        setProblem(at)
        list.current?.querySelectorAll<HTMLElement>('[data-rule-content]')[at]?.querySelector('select')?.focus()
        return null
      }}
    >
      <p className="text-label-sm text-secondary">{t('studio.unit.content.how')}</p>
      {lines.length === 0 && <p className="text-label-sm" data-rule-content-none="">{t('studio.unit.content.none')}</p>}
      {lines.length > 0 && (
        <ul ref={list} role="list" className="flex min-w-0 flex-col gap-3">
          {lines.map((line, at) => {
            const words = { number: formatNumber(at + 1) }
            return (
              <li key={at} className="flex min-w-0 flex-col gap-1.5" data-rule-content={`${line.kind} ${line.place} ${line.rule}`}>
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_auto]">
                  <select value={line.kind} aria-label={t('studio.unit.content.kind', words)} aria-invalid={problem === at || undefined} onChange={(event) => change(at, { kind: event.target.value })} className={`${SMALL} max-md:col-span-2`} data-content-kind="">
                    {CONTENT_SHAPES.map((kind) => <option key={kind} value={kind}>{t(`studio.unit.contentKind.${kind}`)}</option>)}
                  </select>
                  <select value={line.place} aria-label={t('studio.unit.content.place', words)} onChange={(event) => change(at, { place: event.target.value })} className={`${SMALL} max-md:col-span-2`} data-content-place="">
                    {CONTENT_PLACES.map((place) => <option key={place} value={place}>{t(`studio.unit.contentPlace.${place}`)}</option>)}
                  </select>
                  <select value={line.rule} aria-label={t('studio.unit.content.rule', words)} onChange={(event) => change(at, { rule: event.target.value })} className={SMALL} data-content-rule="">
                    {rulesFor(above.content, line.kind, line.place).map((rule) => <option key={rule} value={rule}>{t(`studio.unit.contentRule.${rule}`)}</option>)}
                  </select>
                  <SecondaryButton onClick={() => { setProblem(null); setLines(lines.filter((_, index) => index !== at)) }} aria-label={t('studio.unit.content.remove', words)} className="grid size-9 shrink-0 place-items-center !p-0 max-md:size-11" data-content-remove=""><X aria-hidden="true" className="size-4" /></SecondaryButton>
                </div>
                {problem === at && <p role="alert" className="text-label-sm text-destructive" data-content-twice="">{t('studio.unit.content.twice')}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {add && lines.length < L.content && <SecondaryButton onClick={() => setLines([...lines, add])} className="inline-flex items-center gap-1.5 self-start" data-content-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.unit.content.add')}</SecondaryButton>}
    </Frame>
  )
}

const DIALOGS = { content: ContentDialog, models: ModelsDialog, connections: ConnectionsDialog, monthUsd: BudgetDialog, approverOfUnit: ApproverDialog } as const

export function RuleDialog({ field, ...props }: RuleDialogProps & { field: RuleRow }) {
  const Dialog = DIALOGS[field]
  return <Dialog {...props} />
}
