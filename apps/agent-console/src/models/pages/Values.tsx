/** With which values the models of a role work: temperature, top-p, how much they think, and how far an agent may go. */
import { useId } from 'react'
import { readTypedNumber } from '@nexgile/ui/typed-number'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { type Connection, type Draft, type Range, type Role, type Values as ValuesOfRole, withValue } from '../draft.ts'
import { numberIn } from '../words.ts'

const LEVELS = ['off', 'low', 'medium', 'high'] as const
const STEP = 0.05
const SLOW_AFTER = 30
/** Where the mark stands while nobody has set the value. */
const USUAL = 1

interface ValuesProps {
  /** The id of the heading of the role. */
  of: string
  draft: Draft
  role: Role
  connections: readonly Connection[]
  isOpen: boolean
  change(draft: Draft): void
}

export function Values({ of, draft, role, connections, isOpen, change }: ValuesProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { thinking = 'off', temperature, topP, slowAfter = SLOW_AFTER, keepsThinking = false, agentsMaySet = {} } = draft.values
  const most = Math.min(2, ...draft.models.map(({ connection }) => connections.find(({ name }) => name === connection)?.mostTemperature ?? 2))
  const hasList = draft.models.length > 1
  const set = <Name extends keyof ValuesOfRole>(name: Name, value: ValuesOfRole[Name] | undefined): void => change(withValue(draft, name, value))
  const own = (value: number | undefined): string => (value === undefined ? t('models.value.own') : numberIn(language, value))
  const rangeText = (range: Range | undefined): string => (range ? t('models.agents.range', { from: numberIn(language, range.from), to: numberIn(language, range.to) }) : t('models.agents.any'))
  if (!isOpen) {
    const said: Array<[string, string]> = [
      [t('models.temperature'), own(temperature)], [t('models.topP'), own(topP)], [t('models.thinking'), t(`models.thinking.${thinking}`)],
      ...(keepsThinking ? [[t('models.keepsThinking.name'), t('models.keepsThinking.yes')] satisfies [string, string]] : []),
      ...(hasList ? [[t('models.slowAfter'), t('models.slowAfter.seconds', { count: slowAfter })] satisfies [string, string]] : []),
      ...(role.agentsMaySet.temperature || role.agentsMaySet.topP ? [[t('models.agents'), `${t('models.temperature')}: ${rangeText(agentsMaySet.temperature)}. ${t('models.topP')}: ${rangeText(agentsMaySet.topP)}.`] satisfies [string, string]] : []),
    ]
    return (
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-label">
        {said.map(([name, value]) => (
          <div key={name} className="min-w-0">
            <dt className="text-secondary">{name}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    )
  }
  const setRange = (name: 'temperature' | 'topP', range: Range | undefined): void => {
    const { [name]: _before, ...others } = agentsMaySet
    const next = { ...others, ...(range && { [name]: range }) }
    set('agentsMaySet', Object.keys(next).length === 0 ? undefined : next)
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_10rem]">
        <Slider name={t('models.temperature')} value={temperature} most={most} own={own(temperature)} onChange={(value) => set('temperature', value)} />
        <Slider name={t('models.topP')} value={topP} most={1} own={own(topP)} onChange={(value) => set('topP', value)} />
        <label htmlFor={`${id}-thinking`} className="text-label">
          <span className="mb-1 block font-medium">{t('models.thinking')}</span>
          <select id={`${id}-thinking`} value={thinking} onChange={(event) => set('thinking', event.target.value as (typeof LEVELS)[number])} className={FIELD}>
            {LEVELS.map((level) => (
              <option key={level} value={level}>
                {t(`models.thinking.${level}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className="text-label">
        <summary aria-describedby={of} className="cursor-pointer font-medium pointer-coarse:py-2">{t('models.values.more')}</summary>
        <div className="mt-3 space-y-4">
          {hasList && (
            <label className="flex flex-wrap items-center gap-2">
              <span>{t('models.slowAfter.before')}</span>
              <NumberField label={t('models.slowAfter.label')} value={slowAfter} least={1} most={600} step={1} onChange={(value) => set('slowAfter', Math.round(value))} />
              <span>{t('models.slowAfter.after')}</span>
            </label>
          )}
          <div>
            <label className="flex items-center gap-2 pointer-coarse:min-h-11">
              <input type="checkbox" className="size-4 shrink-0" checked={keepsThinking} aria-describedby={`${id}-keeps`} onChange={(event) => set('keepsThinking', event.target.checked || undefined)} />
              {t('models.keepsThinking')}
            </label>
            <p id={`${id}-keeps`} className="text-secondary">
              {t('models.keepsThinking.more')}
            </p>
          </div>
          <fieldset>
            <legend className="font-medium">{t('models.agents')}</legend>
            <p className="mb-2 text-secondary">{t('models.agents.more')}</p>
            <div className="space-y-2">
              <RangeOfAgents name={t('models.temperature')} most={most} value={agentsMaySet.temperature} usual={{ from: 0, to: Math.max(temperature ?? 0, 0.5) }} onChange={(range) => setRange('temperature', range)} />
              <RangeOfAgents name={t('models.topP')} most={1} value={agentsMaySet.topP} usual={{ from: Math.min(topP ?? 1, 0.5), to: 1 }} onChange={(range) => setRange('topP', range)} />
            </div>
          </fieldset>
        </div>
      </details>
    </div>
  )
}

function Slider({ name, value, most, own, onChange }: { name: string; value: number | undefined; most: number; own: string; onChange(value: number | undefined): void }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <div className="min-w-0 text-label">
      <label htmlFor={id} className="font-medium">
        {t('models.value', { name, value: own })}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={most}
        step={STEP}
        value={value ?? Math.min(USUAL, most)}
        aria-valuetext={own}
        onChange={(event) => onChange(Number(event.target.value))}
        className={`mt-1 block h-8 w-full min-w-0 cursor-pointer accent-accent-solid pointer-coarse:h-11 ${value === undefined ? 'opacity-50' : ''}`}
      />
      {value !== undefined && (
        <button type="button" onClick={() => onChange(undefined)} className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
          {t('models.value.toOwn')}
          <span className="sr-only">: {name}</span>
        </button>
      )}
    </div>
  )
}

/** Without a range, an agent gets what it asks for. */
function RangeOfAgents({ name, most, value, usual, onChange }: { name: string; most: number; value: Range | undefined; usual: Range; onChange(range: Range | undefined): void }) {
  const { t } = useTexts()
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
      <label className="flex items-center gap-2 pointer-coarse:min-h-11">
        <input type="checkbox" className="size-4 shrink-0" checked={value !== undefined} onChange={(event) => onChange(event.target.checked ? usual : undefined)} />
        {t('models.agents.only', { name })}
      </label>
      {value && (
        <span className="flex flex-wrap items-center gap-2">
          <span>{t('models.agents.from')}</span>
          <NumberField label={t('models.agents.from.label', { name })} value={value.from} least={0} most={value.to} step={STEP} onChange={(from) => onChange({ ...value, from })} />
          <span>{t('models.agents.to')}</span>
          <NumberField label={t('models.agents.to.label', { name })} value={value.to} least={value.from} most={most} step={STEP} onChange={(to) => onChange({ ...value, to })} />
        </span>
      )}
    </div>
  )
}

/** What somebody writes is taken when it is a number that is allowed, `0,85` as well as `0.85`. Else the field has the last one again when they leave it. */
export function NumberField({ label, value, least, most, step, digits, className = 'min-h-9 w-20 rounded-lg border border-control bg-paper px-2 py-1 text-label-sm pointer-coarse:min-h-11', onChange, ...rest }: {
  /** Left out: a `label` has its id. */
  label?: string
  id?: string
  value: number
  least: number
  most: number
  step: number
  /** Always so many after the point. */
  digits?: number
  className?: string
  onChange(value: number): void
}) {
  const shown = digits === undefined ? String(value) : value.toFixed(digits)
  return (
    <input
      key={value}
      type="text"
      inputMode={Number.isInteger(step) ? 'numeric' : 'decimal'}
      autoComplete="off"
      enterKeyHint="done"
      aria-label={label}
      defaultValue={shown}
      onBlur={(event) => {
        const written = readTypedNumber(event.target.value)
        if (written.is === 'number' && written.value >= least && written.value <= most) {
          if (written.value !== value) onChange(written.value)
          else event.target.value = shown
        } else event.target.value = shown
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const written = readTypedNumber(event.currentTarget.value)
        const next = (written.is === 'number' ? written.value : value) + (event.key === 'ArrowUp' ? step : -step)
        const within = Math.min(most, Math.max(least, Number(next.toFixed(6))))
        event.currentTarget.value = digits === undefined ? String(within) : within.toFixed(digits)
      }}
      className={className}
      {...rest}
    />
  )
}
