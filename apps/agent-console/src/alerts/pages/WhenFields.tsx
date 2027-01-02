/** What an alert asks: the question, whose runs or which thing it is about, and its numbers. */
import type { ReactNode } from 'react'
import { SEVERITIES, type Severity } from '@nexgile/agent-spec/severity'
import { WORK_KINDS } from '@nexgile/agent-spec/work-kinds'
import { useAgentChoices } from '../../agents/use-agent-choices.ts'
import { amountIn, nameOf } from '../../budgets/words.ts'
import type { TextKey } from '../../i18n/index.ts'
import { nameOfRule } from '../../rules/names.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type AlertDraft, NUMBERS, type Span, type Unit, withKind } from '../form.ts'
import { type AlertsOfArea, type Kind, TIMED, UNTIMED } from '../words.ts'
import { roleTitle, RUNTIME_ROLES } from '../shared.ts'
import type { Wrong } from './Ways.tsx'

export interface WhenProps {
  area: { id: string; name: string }
  all: Pick<AlertsOfArea, 'kinds' | 'roles'>
  draft: AlertDraft
  wrong: Wrong
  set(at: string, draft: AlertDraft): void
}

/** The questions about runs of a package or of an agent. */
const OF_AGENTS: ReadonlySet<Kind> = new Set(['runs_failed', 'run_slow', 'cost', 'score', 'finding', 'rule_found'])

export function WhenFields(props: WhenProps) {
  const { t } = useTexts()
  const { area, all, draft, wrong, set } = props
  const { kind } = draft
  const kinds = all.kinds.includes(kind) ? all.kinds : [kind, ...all.kinds]
  const change = (at: string, next: Partial<AlertDraft>): void => set(at, { ...draft, ...next })
  const number = (at: 'percent' | 'budgetPercent' | 'atLeast' | 'under' | 'runs' | 'days' | 'usd', label: TextKey, after?: string, hint?: string): ReactNode => (
    <Field field={at} label={t(label)} hint={hint} error={wrong.get(at) ?? null}>
      {(shared) => (
        <span className="flex items-center gap-2">
          <input {...shared} inputMode={at === 'atLeast' || at === 'runs' || at === 'days' ? 'numeric' : 'decimal'} autoComplete="off" maxLength={15} value={draft[at]} onChange={(event) => change(at, { [at]: event.target.value })} />
          {after && <span className="shrink-0 text-label">{after}</span>}
        </span>
      )}
    </Field>
  )
  return (
    <>
      <Field field="kind" label={t('alerts.form.when')} hint={t(`alerts.kind.${kind}.does`)} error={wrong.get('kind') ?? null}>
        {(shared) => (
          <select {...shared} value={kind} onChange={(event) => set('all', withKind(draft, event.target.value as Kind))}>
            {kinds.map((one) => (
              <option key={one} value={one}>
                {t(`alerts.kind.${one}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {OF_AGENTS.has(kind) && <OfAgents area={area.id} of={draft.of} error={wrong.get('of') ?? null} set={(of) => change('of', { of })} />}
      {kind === 'budget' && <OfBudget area={area} budget={draft.budget} error={wrong.get('budget') ?? null} set={(budget) => change('budget', { budget })} />}
      {kind === 'connection_away' && <OfConnection area={area.id} connection={draft.connection} error={wrong.get('connection') ?? null} set={(connection) => change('connection', { connection })} />}
      {kind === 'approval_waits' && (
        <Field field="role" label={t('alerts.form.role')} error={wrong.get('role') ?? null}>
          {(shared) => <RoleChoice shared={shared} roles={all.roles.map(({ role }) => role)} role={draft.role} set={(role) => change('role', { role })} />}
        </Field>
      )}
      {(kind === 'score' || kind === 'finding') && (
        <Field field="work" label={t('alerts.form.work')} hint={kind === 'score' ? t('alerts.form.work.hint') : undefined} error={wrong.get('work') ?? null}>
          {(shared) => (
            <select {...shared} value={draft.work} onChange={(event) => change('work', { work: event.target.value as AlertDraft['work'] })}>
              <option value="">{t(kind === 'score' ? 'alerts.form.work.together' : 'alerts.form.work.every')}</option>
              {WORK_KINDS.map((one) => (
                <option key={one} value={one}>
                  {t(`alerts.work.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {kind === 'rule_found' && <OfRule area={area.id} rule={draft.rule} error={wrong.get('rule') ?? null} set={(rule) => change('rule', { rule })} />}
      {(kind === 'finding' || kind === 'rule_found') && (
        <Field field="from" label={t('alerts.form.from')} error={wrong.get('from') ?? null}>
          {(shared) => (
            <select {...shared} value={draft.from} onChange={(event) => change('from', { from: event.target.value as Severity })}>
              {SEVERITIES.map((one) => (
                <option key={one} value={one}>
                  {t(kind === 'finding' ? `alerts.form.from.${one}` : `alerts.form.from.rule.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <div className="grid gap-4 empty:hidden sm:grid-cols-2">
        {kind === 'runs_failed' && (
          <>
            {number('percent', 'alerts.form.percent', '%')}
            <SpanField field="within" label={t('alerts.form.within')} span={draft.within} error={wrong.get('within') ?? null} set={(within) => change('within', { within })} />
            {number('atLeast', 'alerts.form.atLeast')}
          </>
        )}
        {kind === 'rule_found' && (
          <>
            {number('atLeast', 'alerts.form.atLeast.rule')}
            <SpanField field="within" label={t('alerts.form.within.rule')} span={draft.within} error={wrong.get('within') ?? null} set={(within) => change('within', { within })} />
          </>
        )}
        {kind === 'run_slow' && <SpanField field="slow" label={t('alerts.form.slow')} span={draft.slow} hasSeconds error={wrong.get('slow') ?? null} set={(slow) => change('slow', { slow })} />}
        {kind === 'cost' && (
          <>
            {number('usd', 'alerts.form.usd', 'USD')}
            <Field field="per" label={t('alerts.form.per')} error={null}>
              {(shared) => (
                <select {...shared} value={draft.per} onChange={(event) => change('per', { per: event.target.value as AlertDraft['per'] })}>
                  <option value="day">{t('alerts.form.per.day')}</option>
                  <option value="month">{t('alerts.form.per.month')}</option>
                </select>
              )}
            </Field>
          </>
        )}
        {kind === 'budget' && number('budgetPercent', 'alerts.form.budgetPercent', '%')}
        {kind === 'score' && number('under', 'alerts.form.under', undefined, t('alerts.form.under.hint'))}
        {kind === 'queue_long' && number('runs', 'alerts.form.runs')}
        {kind === 'ends_soon' && number('days', 'alerts.form.days', undefined, t('alerts.form.days.hint', { count: NUMBERS.endsInDays }))}
        {kind === 'promise_due' && number('days', 'alerts.form.days', undefined, t('alerts.form.days.promise.hint', { count: NUMBERS.promiseDays.most }))}
        {kind === 'request_due' && number('days', 'alerts.form.days', undefined, t('alerts.form.days.request.hint', { count: NUMBERS.requestDays.most }))}
        {!UNTIMED.has(kind) && kind !== 'tries_over' && kind !== 'calls_wrong' && (
          <SpanField
            field="lasts"
            label={t(kind === 'approval_waits' ? 'alerts.form.lasts.approval_waits' : kind === 'schedule_late' ? 'alerts.form.lasts.schedule_late' : 'alerts.form.lasts')}
            hint={TIMED.has(kind) ? undefined : t('alerts.form.lasts.hint')}
            span={draft.lasts}
            error={wrong.get('lasts') ?? null}
            set={(lasts) => change('lasts', { lasts })}
          />
        )}
      </div>
    </>
  )
}

interface SpanFieldProps {
  field: string
  label: string
  hint?: string | undefined
  span: Span
  hasSeconds?: boolean
  error: ReactNode
  set(span: Span): void
}

function SpanField({ field, label, hint, span, hasSeconds = false, error, set }: SpanFieldProps) {
  const { t } = useTexts()
  const units: Unit[] = [...(hasSeconds || span.unit === 'seconds' ? (['seconds'] as const) : []), 'minutes', 'hours', 'days']
  return (
    <Field field={field} label={label} hint={hint} error={error}>
      {(shared) => (
        <span className="flex gap-2">
          <input {...shared} inputMode="numeric" autoComplete="off" maxLength={6} value={span.count} onChange={(event) => set({ ...span, count: event.target.value })} className={`${FIELD} basis-2/5`} />
          <select aria-label={t('alerts.form.unit', { of: label })} value={span.unit} onChange={(event) => set({ ...span, unit: event.target.value as Unit })} className={`${FIELD} basis-3/5`}>
            {units.map((unit) => (
              <option key={unit} value={unit}>
                {t(`alerts.unit.${unit}`)}
              </option>
            ))}
          </select>
        </span>
      )}
    </Field>
  )
}

interface ChoiceProps {
  area: string
  error: ReactNode
}

function OfAgents({ area, of, error, set }: ChoiceProps & { of: string; set(of: string): void }) {
  const { t } = useTexts()
  const choices = useAgentChoices(area, true)
  const { agents = [], packages = [] } = choices ?? {}
  const isKnown = of === '' || packages.some(({ id }) => id === of) || agents.some((one) => `${one.package}/${one.id}` === of)
  return (
    <Field field="of" label={t('alerts.form.of')} error={error}>
      {(shared) => (
        <select {...shared} value={of} onChange={(event) => set(event.target.value)}>
          <option value="">{t('alerts.form.of.all')}</option>
          {/* one that is not in use any more stays until somebody chooses another one */}
          {!isKnown && <option value={of}>{visible(of)}</option>}
          {packages.length > 0 && (
            <optgroup label={t('alerts.form.of.packages')}>
              {packages.map(({ id, title }) => (
                <option key={id} value={id}>
                  {visible(title)}
                </option>
              ))}
            </optgroup>
          )}
          {agents.length > 0 && (
            <optgroup label={t('alerts.form.of.agents')}>
              {agents.map((one) => (
                <option key={`${one.package}/${one.id}`} value={`${one.package}/${one.id}`}>
                  {t('budgets.form.agent.of', { agent: visible(one.title), package: visible(one.packageTitle) })}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      )}
    </Field>
  )
}

function OfBudget({ area, budget, error, set }: Omit<ChoiceProps, 'area'> & { area: WhenProps['area']; budget: string; set(budget: string): void }) {
  const texts = useTexts()
  const { t } = texts
  const budgets = useAnswer('budgets.list', { params: { area: area.id } }).data?.budgets ?? []
  return (
    <Field field="budget" label={t('alerts.form.budget')} error={error}>
      {(shared) => (
        <select {...shared} value={budget} onChange={(event) => set(event.target.value)}>
          <option value="">{t('alerts.form.budget.any')}</option>
          {budget !== '' && !budgets.some(({ id }) => id === budget) && <option value={budget}>{visible(budget)}</option>}
          {budgets.map((one) => (
            <option key={one.id} value={one.id}>
              {`${nameOf(texts, one, area.name)}: ${t(`budgets.per.${one.per}`, { amount: amountIn(texts, one.what, one.limit) })}`}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

function OfConnection({ area, connection, error, set }: ChoiceProps & { connection: string; set(connection: string): void }) {
  const { t } = useTexts()
  const names = useAnswer('connections.list', { params: { area } }).data?.connections.map(({ name }) => name) ?? []
  return (
    <Field field="connection" label={t('alerts.form.connection')} error={error}>
      {(shared) => (
        <select {...shared} value={connection} onChange={(event) => set(event.target.value)}>
          <option value="">{t('alerts.form.connection.any')}</option>
          {[...new Set([...(connection === '' ? [] : [connection]), ...names])].toSorted().map((name) => (
            <option key={name} value={name}>
              {visible(name)}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

/** Those that hold here, and those that have found something. */
function OfRule({ area, rule, error, set }: ChoiceProps & { rule: string; set(rule: string): void }) {
  const texts = useTexts()
  const { t } = texts
  const content = useAnswer('area.get', { params: { area } }).data?.content
  const found = useAnswer('rule_finds.list', { params: { area }, query: { days: 90 } }).data?.finds ?? []
  const names = new Map<string, string>([
    ...(content?.judged?.questions ?? []).map(({ id }) => [id, nameOfRule(texts, { what: 'rule', rule: id })] as const), ...[...(content?.judged?.own ?? []), ...(content?.own ?? []), ...(content?.topics ?? [])].map(({ name }) => [name, visible(name)] as const),
    ...found.map((one) => [one.rule, nameOfRule(texts, one)] as const),
  ])
  if (rule !== '' && !names.has(rule)) names.set(rule, visible(rule))
  return (
    <Field field="rule" label={t('alerts.form.rule')} error={error}>
      {(shared) => (
        <select {...shared} value={rule} onChange={(event) => set(event.target.value)}>
          <option value="">{t('alerts.form.rule.any')}</option>
          {[...names].toSorted(([, a], [, b]) => a.localeCompare(b)).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

function RoleChoice({ shared, roles, role, set }: { shared: object; roles: readonly string[]; role: string; set(role: string): void }) {
  const texts = useTexts()
  return (
    <select {...shared} value={role} onChange={(event) => set(event.target.value)}>
      <option value="">{texts.t('alerts.form.role.any')}</option>
      {[...new Set([...(role === '' ? [] : [role]), 'approver', ...roles.filter((one) => !RUNTIME_ROLES.includes(one)), 'operator', 'administrator'])].map((one) => (
        <option key={one} value={one}>
          {roleTitle(texts, one)}
        </option>
      ))}
    </select>
  )
}
