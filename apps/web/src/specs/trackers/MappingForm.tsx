/**
 * What the tickets of one copied Jira project become (JSY-1.2): its types, statuses and ways of being closed with a choice
 * each, the own fields, the day and the order of the import, and what that makes of the tickets in numbers. The sets of the
 * organisation and the buttons are the page's (`MappingPage.tsx`).
 *
 * Presentation only. A person who may not change it reads the same rows with the choice as words.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TRACKER_GROUPINGS, TRACKER_STATUS_TARGETS, TRACKER_TYPE_TARGETS, type TrackerMappingView } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { byUse, FIELD_NAMES, GROUPING_KEYS, MAPPED_FIELD_KEYS, numberRows, STATUS_TARGET_KEYS, TYPE_TARGET_KEYS, type MappingDraft } from './mapping-model'
import { CATEGORY_KEYS } from './model'

const LINK = 'inline-flex min-h-9 w-fit items-center rounded text-label-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface MappingFormProps {
  view: TrackerMappingView
  draft: MappingDraft
  /** The draft is not what is saved, so the numbers are of something else. */
  changed: boolean
  busy: boolean
  locale: string
  /** `YYYY-MM-DD`, the latest day that can be chosen. */
  today: string
  onChange(change: Partial<MappingDraft>): void
}

export function MappingForm({ view, draft, changed, busy, locale, today, onChange }: MappingFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const editable = view.canManage
  const number = (n: number) => formatNumber(n, { locale })
  const replaced = <T extends object>(rows: readonly T[], row: T, change: Partial<T>): T[] => rows.map((one) => (one === row ? { ...one, ...change } : one))
  const choice = (label: string, value: string, options: ReadonlyArray<readonly [value: string, label: string]>, pick: (value: string) => void) =>
    editable ? (
      <select value={value} disabled={busy} aria-label={label} onChange={(event) => pick(event.target.value)} className={`${SPECS_FIELD} h-9 @lg:w-72`}>
        {options.map(([option, words]) => <option key={option} value={option}>{words}</option>)}
      </select>
    ) : (
      <span className="wrap-anywhere">{options.find(([option]) => option === value)?.[1]}</span>
    )
  const more = (row: { decided: boolean }) => (view.savedAt !== null && !row.decided ? t('specs.trackers.mapping.new') : null)

  return (
    <>
      <Numbers view={view} changed={changed} locale={locale} />

      <Section name="types" title={t('specs.trackers.mapping.types')} help={t('specs.trackers.mapping.typesHelp')}>
        <Rows
          name="types"
          rows={draft.types}
          locale={locale}
          row={(type) => ({
            id: type.id,
            name: type.name,
            facts: [t('specs.trackers.tickets', { count: type.tickets, number: number(type.tickets) }), more(type)],
            choice: choice(t('specs.trackers.mapping.becomesOf', { name: type.name }), type.to, TRACKER_TYPE_TARGETS.map((to) => [to, t(TYPE_TARGET_KEYS[to])] as const), (to) => onChange({ types: replaced(draft.types, type, { to: to as (typeof type)['to'] }) })),
          })}
        />
      </Section>

      <Section name="statuses" title={t('specs.trackers.mapping.statuses')} help={t('specs.trackers.mapping.statusesHelp')}>
        <Rows
          name="statuses"
          rows={draft.statuses}
          locale={locale}
          row={(status) => ({
            id: status.id,
            name: status.name,
            facts: [t('specs.trackers.tickets', { count: status.tickets, number: number(status.tickets) }), status.category && t('specs.trackers.mapping.inJira', { category: t(CATEGORY_KEYS[status.category]) }), more(status)],
            choice: choice(t('specs.trackers.mapping.becomesOf', { name: status.name }), status.to, TRACKER_STATUS_TARGETS.map((to) => [to, t(STATUS_TARGET_KEYS[to])] as const), (to) => onChange({ statuses: replaced(draft.statuses, status, { to: to as (typeof status)['to'] }) })),
          })}
        />
      </Section>

      {draft.resolutions.length > 0 && (
        <Section name="resolutions" title={t('specs.trackers.mapping.resolutions')} help={t('specs.trackers.mapping.resolutionsHelp')}>
          <Rows
            name="resolutions"
            rows={draft.resolutions}
            locale={locale}
            row={(resolution) => ({
              id: resolution.name,
              name: resolution.name,
              facts: [t('specs.trackers.tickets', { count: resolution.tickets, number: number(resolution.tickets) }), more(resolution)],
              choice: choice(t('specs.trackers.mapping.meansOf', { name: resolution.name }), resolution.dropped ? 'dropped' : 'built', [['built', t('specs.trackers.mapping.built')], ['dropped', t('specs.trackers.mapping.notBuilt')]], (to) => onChange({ resolutions: replaced(draft.resolutions, resolution, { dropped: to === 'dropped' }) })),
            })}
          />
        </Section>
      )}

      <Section name="fields" title={t('specs.trackers.mapping.fields.title')} help={t('specs.trackers.mapping.fields.help')}>
        {view.copiedFields.length === 0 ? <p className="text-label-sm" data-mapping-fields-none="">{t('specs.trackers.mapping.fields.none')}</p> : (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
            {FIELD_NAMES.map((name) => (
              <Row key={name} id={name} name={t(MAPPED_FIELD_KEYS[name])} facts={[]}>
                {choice(t(MAPPED_FIELD_KEYS[name]), draft.fields[name]?.id ?? '', [['', t('specs.trackers.mapping.fields.empty')], ...view.copiedFields.map((field) => [field.id, field.name] as const)], (picked) => {
                  const field = view.copiedFields.find((one) => one.id === picked)
                  onChange({ fields: { ...draft.fields, [name]: field ? { id: field.id, name: field.name } : null } })
                })}
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section name="which" title={t('specs.trackers.mapping.which')}>
        {editable ? (
          <>
            <div className="flex min-w-0 flex-col gap-1.5 text-label-sm">
              <label htmlFor={`${id}-since`} className="font-medium">{t('specs.trackers.mapping.since')}</label>
              <input id={`${id}-since`} type="date" value={draft.notChangedSince ?? ''} max={today} disabled={busy} aria-describedby={`${id}-since-hint`} onChange={(event) => onChange({ notChangedSince: event.target.value || null })} className={`${SPECS_FIELD} h-9 max-w-56`} data-mapping-since="" />
              <p id={`${id}-since-hint`} className="text-foreground/70">{t('specs.trackers.mapping.sinceHint')}</p>
            </div>
            <fieldset className="flex min-w-0 flex-col gap-2 text-label-sm" disabled={busy}>
              <legend className="mb-1.5 font-medium">{t('specs.trackers.mapping.groupBy')}</legend>
              {TRACKER_GROUPINGS.map((by) => (
                <label key={by} className="flex min-h-6 min-w-0 items-center gap-2">
                  <input type="radio" name={`${id}-group`} value={by} checked={draft.groupBy === by} onChange={() => onChange({ groupBy: by })} className="size-4 shrink-0 accent-accent-solid" data-mapping-group={by} />
                  <span className="min-w-0 wrap-anywhere">{t(GROUPING_KEYS[by])}</span>
                </label>
              ))}
            </fieldset>
          </>
        ) : (
          <dl className="flex min-w-0 flex-col gap-3 text-label-sm">
            <div>
              <dt className="font-medium">{t('specs.trackers.mapping.since')}</dt>
              <dd data-mapping-since="">{draft.notChangedSince ? formatDate(`${draft.notChangedSince}T00:00:00Z`, { locale, timeZone: 'UTC' }) : t('specs.trackers.mapping.sinceNone')}</dd>
            </div>
            <div>
              <dt className="font-medium">{t('specs.trackers.mapping.groupBy')}</dt>
              <dd data-mapping-group={draft.groupBy}>{t(GROUPING_KEYS[draft.groupBy])}</dd>
            </div>
          </dl>
        )}
      </Section>
    </>
  )
}

function Section({ name, title, help, children }: { name: string; title: string; help?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-mapping-section={name}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={id} className="text-label font-semibold">{title}</h3>
        {help && <p className="text-label-sm text-foreground/70">{help}</p>}
      </div>
      {children}
    </section>
  )
}

interface RowParts {
  id: string
  name: string
  facts: ReadonlyArray<string | null>
  choice: ReactNode
}

/** Those that no ticket has stay behind a button: a Jira often has a hundred statuses, and a project uses five. */
function Rows<T extends { tickets: number }>({ name, rows, locale, row }: { name: string; rows: readonly T[]; locale: string; row(one: T): RowParts }) {
  const { t } = useTranslation()
  const id = useId()
  const [all, setAll] = useState(false)
  const { used, unused } = byUse(rows)
  // with none in use (the first reading is not at its end) there is nothing to put away
  const away = used.length > 0 ? unused : []
  const shown = used.length === 0 ? rows : all ? [...used, ...away] : used
  return (
    <>
      <ul id={id} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background" data-mapping-rows={name}>
        {shown.map((one) => {
          const parts = row(one)
          return <Row key={parts.id} id={parts.id} name={parts.name} facts={parts.facts}>{parts.choice}</Row>
        })}
      </ul>
      {away.length > 0 && (
        <button type="button" className={LINK} aria-expanded={all} aria-controls={id} onClick={() => setAll((open) => !open)} data-mapping-unused={away.length}>
          {all ? t('specs.trackers.mapping.hideUnused') : t('specs.trackers.mapping.showUnused', { count: away.length, number: formatNumber(away.length, { locale }) })}
        </button>
      )}
    </>
  )
}

function Row({ id, name, facts, children }: { id: string; name: string; facts: ReadonlyArray<string | null>; children: ReactNode }) {
  const said = facts.filter((fact) => fact !== null)
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 text-label-sm" data-mapping-row={id}>
      <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
        <span className="font-medium wrap-anywhere">{name}</span>
        {said.length > 0 && <span className="flex flex-wrap gap-x-3 text-caption text-foreground/70">{said.map((fact) => <span key={fact}>{fact}</span>)}</span>}
      </span>
      <span className="flex min-w-0 max-w-full basis-full @lg:basis-auto">{children}</span>
    </li>
  )
}

function Numbers({ view, changed, locale }: { view: TrackerMappingView; changed: boolean; locale: string }) {
  const { t } = useTranslation()
  const { numbers } = view
  const number = (n: number) => formatNumber(n, { locale })
  return (
    <Section name="numbers" title={t('specs.trackers.mapping.numbers.title')}>
      <div className="flex min-w-0 flex-col gap-2 text-label-sm">
        <p data-mapping-read={numbers.read}>{t('specs.trackers.mapping.numbers.read', { count: numbers.read, number: number(numbers.read) })}</p>
        <dl className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
          {numberRows(numbers).map((row) => (
            <div key={row.name} className="flex min-w-0 items-baseline justify-between gap-4 px-3 py-1.5" data-mapping-number={row.name} data-count={row.count}>
              <dt className="min-w-0 wrap-anywhere">{t(row.key)}</dt>
              <dd className="shrink-0 tabular-nums">{number(row.count)}</dd>
            </div>
          ))}
        </dl>
        {changed && <p className="text-foreground/70" data-mapping-numbers-old="">{t('specs.trackers.mapping.numbers.saved')}</p>}
      </div>
    </Section>
  )
}
