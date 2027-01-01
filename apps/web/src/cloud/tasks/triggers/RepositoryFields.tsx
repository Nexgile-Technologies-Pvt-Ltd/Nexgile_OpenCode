/**
 * AUT-3: the fields of an event of a repository: the host, whose words the form then follows, the filters as rows of a field, a comparison and a value,
 * and **Only by people who may write**. A host that has no such event, or that is not connected yet, stands grey, and the form says why.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import {
  FIELDS_OF_EVENT, opsOf, partsOf, REPOSITORY_FILTERS_MAX, valuesOf, type GitPlace, type RepositoryEventField, type RepositoryEventType, type RepositoryFilter, type RepositoryFilterOp, type TriggerSystem,
} from '@nexgile/platform-client'
import { SettingsSegmentedControl } from '@/components/settings/SettingsSegmentedControl'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { formatList, formatNumber } from '../../../format'
import { SYSTEM_NAMES } from '../../../shell/trigger-names'
import { useChange } from '../parts'
import { useOnce } from '../task-page'
import { canHear, fieldWord, HOST_NAMES, isHost, LACKS, OPS, valueWord } from './repository-words'
import { changedRule, ruleName, withOne } from './trigger-form'
import type { Asks } from './TriggerFields'

/** The hosts of code. The one that is asked for by its name is chosen at first, else the first one that is connected and has the event. */
export function Hosts({ client, place, type, system, onSystem }: Asks & { type: RepositoryEventType; system: TriggerSystem | undefined; onSystem(system: TriggerSystem): void }) {
  const { t } = useTranslation()
  const [places, setPlaces] = useState<readonly GitPlace[] | null>(null)
  const asking = useChange()
  useOnce(() => void asking.run(async () => setPlaces((await client.call('tasks.triggers.offer', { params: place })).places)))
  const chosen = isHost(system) && canHear(system, type, places) ? system : null
  const first = places && HOST_NAMES.find((host) => canHear(host, type, places))
  // when nobody can say what is connected, the list of repositories says what is wrong
  const falls = chosen ? null : (first ?? (asking.problem ? HOST_NAMES.find((host) => canHear(host, type)) : null))
  const choose = useRef(onSystem)
  choose.current = onSystem
  useEffect(() => {
    if (falls) choose.current(falls)
  }, [falls])
  const without = HOST_NAMES.some((host) => !canHear(host, type)) || (type === 'deployment_finished' && places?.includes('bitbucket_server') === true)
  const away = places ? HOST_NAMES.filter((host) => canHear(host, type) && !canHear(host, type, places)) : []
  return (
    <div className="min-w-0" data-trigger-field="host">
      <p aria-hidden className="mb-1.5 text-label font-medium text-foreground">{t('cloud.taskStarts.triggers.field.host')}</p>
      <SettingsSegmentedControl
        aria-label={t('cloud.taskStarts.triggers.field.host')}
        className="flex-wrap"
        value={chosen ?? ''}
        onValueChange={(host) => isHost(host as TriggerSystem) && onSystem(host as TriggerSystem)}
        options={HOST_NAMES.map((host) => ({ value: host as string, label: SYSTEM_NAMES[host], disabled: !canHear(host, type, places) }))}
      />
      <div role="status" className="text-label-sm text-secondary empty:hidden">
        {without && <p className="mt-1" data-trigger-lacks="">{t(LACKS[type]!)}</p>}
        {away.length > 0 && <p className="mt-1" data-trigger-away="">{t('cloud.taskStarts.triggers.lacks.connection', { count: away.length, systems: formatList(away.map((host) => SYSTEM_NAMES[host])) })}</p>}
      </div>
    </div>
  )
}

/** Examples as they stand at every host, the same in every language. */
const EXAMPLES: Readonly<Partial<Record<RepositoryEventField, string>>> = { author: 'mia', text: 'agent', base: 'main', head: 'receipts', branch: 'main', labels: 'bug', name: 'test', tag: 'v', environment: 'production' }
const PATTERN = '^release/[0-9]+'

interface RulesProps {
  type: RepositoryEventType
  system: TriggerSystem | undefined
  label: string
  rules: readonly RepositoryFilter[]
  problems: Readonly<Record<string, string>>
  onChange(rules: readonly RepositoryFilter[]): void
  onAdd(): void
}

export function Rules({ type, system = undefined, label, rules, problems, onChange, onAdd }: RulesProps) {
  const { t } = useTranslation()
  const box = useRef<HTMLFieldSetElement>(null)
  const id = useId()
  /** The row that was added goes on at its first field; where one was taken away, the next one, or the button below them. */
  const goesTo = useRef<number | null>(null)
  useEffect(() => {
    const row = goesTo.current
    if (row === null) return
    goesTo.current = null
    const next = box.current?.querySelector<HTMLElement>(`[data-trigger-field="${ruleName(Math.min(row, rules.length - 1))}"] button`) ?? box.current?.querySelector<HTMLElement>('[data-trigger-rule-add]')
    next?.focus()
  })
  const change = (row: number, to: Partial<RepositoryFilter>) => onChange(rules.map((rule, i) => (i === row ? changedRule(type, rule, to) : rule)))
  const hasList = rules.some((rule) => (rule.op === 'one_of' || rule.op === 'not_one_of') && !valuesOf(type, rule.field))
  return (
    <fieldset ref={box} className="min-w-0" data-trigger-field="filters">
      <legend className="mb-1.5 text-label font-medium text-foreground">{label}</legend>
      {rules.length === 0 ? (
        <p className="text-label-sm text-secondary">{t('cloud.taskStarts.triggers.rule.noRules')}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-2">
          {rules.map((rule, row) => (
            <Rule
              key={row}
              id={`${id}-${row}`}
              type={type}
              system={system ?? null}
              rule={rule}
              row={row}
              problem={problems[ruleName(row)]}
              onChange={(to) => change(row, to)}
              onRemove={() => {
                goesTo.current = row
                onChange(rules.filter((_, i) => i !== row))
              }}
            />
          ))}
        </ul>
      )}
      {hasList && <p className="mt-1 text-label-sm text-secondary">{t('cloud.taskStarts.triggers.rule.commas')}</p>}
      {rules.length < REPOSITORY_FILTERS_MAX && (
        <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={() => { goesTo.current = rules.length; onAdd() }} data-trigger-rule-add="">
          <Plus aria-hidden className="size-3.5" />
          {t('cloud.taskStarts.triggers.rule.add')}
        </Button>
      )}
    </fieldset>
  )
}

function Rule({ id, type, system, rule, row, problem, onChange, onRemove }: { id: string; type: RepositoryEventType; system: TriggerSystem | null; rule: RepositoryFilter; row: number; problem: string | undefined; onChange(to: Partial<RepositoryFilter>): void; onRemove(): void }) {
  const { t } = useTranslation()
  const number = formatNumber(row + 1)
  const few = valuesOf(type, rule.field)
  const ticked = partsOf(rule.value).map((one) => one.toLowerCase())
  return (
    <li className="min-w-0 rounded-md max-sm:border max-sm:border-border max-sm:p-2" data-trigger-field={ruleName(row)} data-trigger-rule={rule.field}>
      <div role="group" aria-label={t('cloud.taskStarts.triggers.rule.number', { number })} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,9rem)_minmax(0,1fr)_auto]">
        <Select value={rule.field} onValueChange={(field) => onChange({ field: field as RepositoryEventField })}>
          <SelectTrigger aria-label={t('cloud.taskStarts.triggers.rule.field', { number })} className="min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
          <SelectContent className="z-floating-menu">
            {FIELDS_OF_EVENT[type].map((field) => <SelectItem key={field} value={field}>{fieldWord(type, field, system, t)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={rule.op} onValueChange={(op) => onChange({ op: op as RepositoryFilterOp })}>
          <SelectTrigger aria-label={t('cloud.taskStarts.triggers.rule.op', { number })} className="min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
          <SelectContent className="z-floating-menu">
            {opsOf(type, rule.field).map((op) => <SelectItem key={op} value={op}>{t(OPS[op])}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="min-w-0 max-sm:order-last max-sm:col-span-3">
          {few ? (
            <div role="group" aria-label={t('cloud.taskStarts.triggers.rule.value', { number })} className="flex min-h-control-lg min-w-0 flex-wrap items-center gap-x-4">
              {few.map((value) => (
                <label key={value} className="flex min-h-control cursor-pointer items-center gap-2 text-label text-foreground max-sm:min-h-11">
                  <input type="checkbox" className="size-4 shrink-0 accent-[var(--accent)]" checked={ticked.includes(value)} onChange={(event) => onChange(withOne(rule, few, value, event.target.checked))} data-trigger-check={value} />
                  {valueWord(value, system, t)}
                </label>
              ))}
            </div>
          ) : (
            <Input
              value={rule.value}
              maxLength={500}
              autoComplete="off"
              spellCheck={rule.field === 'text' || rule.field === 'title'}
              placeholder={rule.op === 'pattern' ? PATTERN : EXAMPLES[rule.field]}
              aria-label={t('cloud.taskStarts.triggers.rule.value', { number })}
              {...(problem ? { 'aria-invalid': true, 'aria-describedby': `${id}-problem` } : {})}
              onChange={(event) => onChange({ value: event.target.value })}
              data-trigger-rule-value=""
            />
          )}
        </div>
        <IconButton type="button" size="lg" aria-label={t('cloud.taskStarts.triggers.rule.remove', { number })} icon={<X aria-hidden />} onClick={onRemove} data-trigger-rule-remove="" />
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="mt-1 text-label-sm text-destructive" data-trigger-problem={ruleName(row)}>{t(problem)}</p>}
    </li>
  )
}

/** On until somebody switches it off, and then the form says what that opens. */
export function Writers({ label, isOn, onChange }: { label: string; isOn: boolean; onChange(isOn: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 items-start gap-3" data-trigger-field="requireWriteAccess">
      <Switch id={id} checked={isOn} onCheckedChange={onChange} aria-describedby={`${id}-hint`} data-trigger-check="requireWriteAccess" />
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-label font-medium text-foreground">{label}</label>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(isOn ? 'cloud.taskStarts.triggers.field.writersHint' : 'cloud.taskStarts.triggers.field.writersOff')}</p>
      </div>
    </div>
  )
}
