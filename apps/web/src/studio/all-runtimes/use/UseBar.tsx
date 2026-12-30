/** What somebody chooses for the report of the use: the time, what stands beside it, one or two groupings, and the columns. All of it stands in the address. */
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Columns3 } from 'lucide-react'
import { STUDIO_USE_BESIDE, STUDIO_USE_BY, STUDIO_USE_TIMES, STUDIO_USUAL_USE_COLUMNS, type StudioUseBeside, type StudioUseBy, type StudioUseColumn, type StudioUseTime } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { FIELD } from '../../release/parts'
import { COLUMN_GROUPS, COLUMNS, DAYS, inOrder, isDay, namesPeople, thenOf, type Asked } from './asked'
import { byWords } from './words'

const SELECT = `${FIELD} h-10 max-w-full max-[30rem]:h-11`
const TIME = {
  today: 'studio.use.time.today', yesterday: 'studio.use.time.yesterday', this_week: 'studio.use.time.this_week', last_week: 'studio.use.time.last_week', '7_days': 'studio.use.time.last_7_days', '30_days': 'studio.use.time.last_30_days',
  '90_days': 'studio.use.time.last_90_days', this_month: 'studio.use.time.this_month', last_month: 'studio.use.time.last_month', this_quarter: 'studio.use.time.this_quarter', last_quarter: 'studio.use.time.last_quarter',
  '6_months': 'studio.use.time.last_6_months', '12_months': 'studio.use.time.last_12_months',
} as const satisfies Record<StudioUseTime, string>
const BESIDE = { before: 'studio.use.beside.before', year_ago: 'studio.use.beside.year_ago', nothing: 'studio.use.beside.nothing' } as const satisfies Record<StudioUseBeside, string>
const NONE = 'none'

export interface UseBarProps {
  asked: Asked
  onAsked(next: Asked): void
  columns: readonly StudioUseColumn[]
  /** Null: the usual ones. */
  onColumns(columns: readonly StudioUseColumn[] | null): void
  /** An Owner or an Admin: they alone can take a report apart by person. */
  seesPeople: boolean
  /** The days that show now, for whoever wants others. */
  shown: { from: string; to: string } | null
  children?: ReactNode
}

function Choice({ name, label, value, onChange, children }: { name: string; label: string; value: string; onChange(value: string): void; children: ReactNode }) {
  const id = useId()
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-2">
      <label htmlFor={id} className="shrink-0 text-label-sm text-secondary">{label}</label>
      <select id={id} value={value} onChange={({ target }) => onChange(target.value)} className={SELECT} data-use-choice={name}>{children}</select>
    </span>
  )
}

export function UseBar({ asked, onAsked, columns, onColumns, seesPeople, shown, children }: UseBarProps) {
  const { t } = useTranslation()
  const { time, beside, by, then } = asked
  const allowed = (one: StudioUseBy): boolean => one !== 'person' || seesPeople || namesPeople(asked)
  const groupBy = (next: StudioUseBy): void => {
    // whoever takes the second one for the first means them the other way round
    const second = then === next ? by : then
    onAsked({ ...asked, by: next, then: second !== null && thenOf(next).includes(second) ? second : null })
  }
  const timeOf = (value: string): Asked['time'] => (value === DAYS ? (shown ?? { from: '', to: '' }) : { name: value as StudioUseTime })
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label={t('studio.use.title')} data-use-bar="">
      <Choice name="time" label={t('studio.use.time')} value={'name' in time ? time.name : DAYS} onChange={(value) => onAsked({ ...asked, time: timeOf(value) })}>
        {STUDIO_USE_TIMES.map((one) => <option key={one} value={one}>{t(TIME[one])}</option>)}
        <option value={DAYS}>{t('studio.use.time.days')}</option>
      </Choice>
      {'from' in time && <TwoDays key={`${time.from} ${time.to}`} time={time} onShow={(days) => onAsked({ ...asked, time: days })} />}
      <Choice name="beside" label={t('studio.use.beside')} value={beside} onChange={(value) => onAsked({ ...asked, beside: value as StudioUseBeside })}>
        {STUDIO_USE_BESIDE.map((one) => <option key={one} value={one}>{t(BESIDE[one])}</option>)}
      </Choice>
      <Choice name="by" label={t('studio.use.by')} value={by} onChange={(value) => groupBy(value as StudioUseBy)}>
        {STUDIO_USE_BY.filter(allowed).map((one) => <option key={one} value={one}>{byWords(t, one)}</option>)}
      </Choice>
      <Choice name="then" label={t('studio.use.then')} value={then ?? NONE} onChange={(value) => onAsked({ ...asked, then: value === NONE ? null : (value as StudioUseBy) })}>
        <option value={NONE}>{t('studio.use.then.none')}</option>
        {thenOf(by).filter(allowed).map((one) => <option key={one} value={one}>{byWords(t, one)}</option>)}
      </Choice>
      <span className="flex min-w-0 flex-wrap items-center gap-2 lg:ms-auto"><ColumnsButton columns={columns} onColumns={onColumns} />{children}</span>
    </div>
  )
}

function TwoDays({ time, onShow }: { time: { from: string; to: string }; onShow(days: { from: string; to: string }): void }) {
  const { t } = useTranslation()
  const id = useId()
  const show = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const [from, to] = [String(form.get('from')), String(form.get('to'))]
    if (isDay(from) && isDay(to)) onShow(inOrder({ from, to }))
  }
  return (
    <form onSubmit={show} className="flex min-w-0 flex-wrap items-center gap-2" data-use-days="">
      {(['from', 'to'] as const).map((name) => (
        <span key={name} className="inline-flex min-w-0">
          <label htmlFor={`${id}-${name}`} className="sr-only">{t(name === 'from' ? 'studio.use.days.from' : 'studio.use.days.to')}</label>
          <input id={`${id}-${name}`} type="date" name={name} required defaultValue={time[name]} className={SELECT} />
        </span>
      ))}
      <SecondaryButton type="submit">{t('studio.use.days.show')}</SecondaryButton>
    </form>
  )
}

const GROUP = { use: 'studio.use.columns.use', cost: 'studio.use.columns.cost', speed: 'studio.use.columns.speed', end: 'studio.use.columns.end' } as const satisfies Record<keyof typeof COLUMN_GROUPS, string>
export const COLUMN_WORDS = {
  runs: ['studio.use.column.runs', 'studio.use.column.runs.more'], all_runs: ['studio.use.column.all_runs', 'studio.use.column.all_runs.more'], talks: ['studio.use.column.talks', 'studio.use.column.talks.more'],
  people: ['studio.use.column.people', 'studio.use.column.people.more'], tokens: ['studio.use.column.tokens', 'studio.use.column.tokens.more'], tokens_in: ['studio.use.column.tokens_in', 'studio.use.column.tokens_in.more'],
  tokens_cached: ['studio.use.column.tokens_cached', 'studio.use.column.tokens_cached.more'], tokens_out: ['studio.use.column.tokens_out', 'studio.use.column.tokens_out.more'],
  tokens_thinking: ['studio.use.column.tokens_thinking', 'studio.use.column.tokens_thinking.more'], cost: ['studio.use.column.cost', 'studio.use.column.cost.more'],
  cost_per_run: ['studio.use.column.cost_per_run', 'studio.use.column.cost_per_run.more'], cost_share: ['studio.use.column.cost_share', 'studio.use.column.cost_share.more'],
  middle_time: ['studio.use.column.middle_time', 'studio.use.column.middle_time.more'], average_time: ['studio.use.column.average_time', 'studio.use.column.average_time.more'],
  p95_time: ['studio.use.column.p95_time', 'studio.use.column.p95_time.more'], first_word: ['studio.use.column.first_word', 'studio.use.column.first_word.more'], failed: ['studio.use.column.failed', 'studio.use.column.failed.more'],
  waited: ['studio.use.column.waited', 'studio.use.column.waited.more'], score: ['studio.use.column.score', 'studio.use.column.score.more'], time_saved: ['studio.use.column.time_saved', 'studio.use.column.time_saved.more'],
} as const satisfies Record<StudioUseColumn, readonly [string, string]>

function ColumnsButton({ columns, onColumns }: Pick<UseBarProps, 'columns' | 'onColumns'>) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<readonly StudioUseColumn[] | null>(null)
  const close = (): void => setChosen(null)
  return (
    <>
      <SecondaryButton onClick={() => setChosen(columns)} className="gap-1.5" data-use-columns={columns.length}>
        <Columns3 aria-hidden="true" className="size-4 shrink-0" />{t('studio.use.columns', { number: formatNumber(columns.length), of: formatNumber(COLUMNS.length) })}
      </SecondaryButton>
      {chosen && (
        <SettingsDialog
          name="studio-use-columns" title={t('studio.use.columns.title')} description={<p>{t('studio.use.columns.remembered')}</p>} wide="lg" scrollBody onClose={close}
          onSubmit={() => {
            if (chosen.length === 0) return
            onColumns(chosen.join() === STUDIO_USUAL_USE_COLUMNS.join() ? null : chosen)
            close()
          }}
          actions={<>
            <SecondaryButton onClick={() => setChosen(STUDIO_USUAL_USE_COLUMNS)}>{t('studio.use.columns.usual')}</SecondaryButton>
            <SecondaryButton onClick={close}>{t('common.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={chosen.length === 0}>{t('studio.use.columns.show')}</PrimaryButton>
          </>}
        >
          <div className="grid min-w-0 gap-x-6 gap-y-4 sm:grid-cols-2">
            {(Object.keys(COLUMN_GROUPS) as Array<keyof typeof COLUMN_GROUPS>).map((group) => (
              <fieldset key={group} className="min-w-0">
                <legend className="mb-1 text-label font-semibold">{t(GROUP[group])}</legend>
                {COLUMN_GROUPS[group].map((column) => (
                  <label key={column} className="flex min-h-8 min-w-0 items-start gap-2 py-1 text-label pointer-coarse:min-h-11 pointer-coarse:py-2.5">
                    <input
                      type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={chosen.includes(column)} data-use-column={column}
                      onChange={({ target }) => setChosen(COLUMNS.filter((one) => (one === column ? target.checked : chosen.includes(one))))}
                    />
                    <span className="min-w-0">{t(COLUMN_WORDS[column][0])}<span className="block text-label-sm text-secondary">{t(COLUMN_WORDS[column][1])}</span></span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          {chosen.length === 0 && <Notice>{t('studio.use.columns.none')}</Notice>}
        </SettingsDialog>
      )}
    </>
  )
}
