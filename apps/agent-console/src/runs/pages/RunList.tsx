/** The runs of an area, the newest first, with their search. The address has the search in it, so that "back" and a link come to the same list. */
import type { FormEvent } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { nameOfRun } from '../name.ts'
import { PartOf } from './PartOf.tsx'
import { StateMark } from './StateMark.tsx'
import { useTimes } from './useTimes.ts'
import { Waits } from './Waits.tsx'

const EVERY_MS = 5000
/** What people look for: several states stand together. */
const CHOICES = [
  ['', 'runs.list.any'],
  ['queued,running,waiting,paused', 'runs.list.open'],
  ['waiting', 'runs.state.waiting'],
  ['failed,overdue', 'runs.list.bad'],
  ['done', 'runs.state.done'],
  ['canceled', 'runs.state.canceled'],
] as const satisfies ReadonlyArray<readonly [string, TextKey]>

export function RunList({ area }: Pick<ConsolePageProps, 'area'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, state, before] = [asked.get('search')?.trim() ?? '', CHOICES.find(([value]) => value === asked.get('state'))?.[0] ?? '', asked.get('before') ?? '']
  const known = useAnswer('runs.list', { params: { area: area.id }, query: { ...(search && { search }), ...(state && { state }), ...(before && { before }) } }, { every: EVERY_MS })
  const runs = known.data?.runs ?? []
  const times = useTimes(runs.at(-1)?.createdAt, runs[0]?.createdAt)
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'runs') + (text && `?${text}`))
  }
  const find = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    go({ search: String(form.get('search')).trim(), state: String(form.get('state')) })
  }
  return (
    <Page title={t('runs.title')}>
      {/* a new address fills the form anew */}
      <form key={`${search} ${state}`} role="search" onSubmit={find} className="mb-4 flex max-w-4xl flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-64 text-label">
          <span className="mb-1 block text-secondary">{t('runs.list.search')}</span>
          <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
        </label>
        <label className="basis-48 text-label">
          <span className="mb-1 block text-secondary">{t('runs.list.state')}</span>
          <select name="state" defaultValue={state} className={FIELD}>
            {CHOICES.map(([value, name]) => (
              <option key={value} value={value}>
                {t(name)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">{t('runs.list.find')}</Button>
      </form>
      <KnownPart known={known}>
        {runs.length === 0 ? (
          <Notice>{t(search || state || before ? 'runs.list.nothing' : 'runs.list.empty')}</Notice>
        ) : (
          <ul className="max-w-4xl divide-y divide-subtle rounded-lg border bg-paper">
            {runs.map((run) => (
              <li key={run.id} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_12rem]">
                <div className="min-w-0">
                  <Link to={areaPath(area.id, 'runs', run.id)} className="font-medium break-words underline-offset-2 hover:underline">
                    {nameOfRun(run)}
                  </Link>
                  <p className="text-label break-words text-secondary">
                    {run.workflow} · {run.package}
                    <PartOf run={run} />
                    {run.isTest && ` · ${t('runs.test')}`}
                    {run.door && ` · ${t(run.door.namedCase ? 'runs.door' : 'runs.door.noCase')}`}
                  </p>
                  <Waits waitsFor={run.waitsFor} moment={times.moment} />
                </div>
                <div>
                  <StateMark state={run.state} />
                </div>
                <div className="text-label text-secondary">
                  <p>
                    <time dateTime={run.createdAt}>{times.moment(run.createdAt)}</time>
                  </p>
                  <Cost usd={run.costUsd} />
                </div>
              </li>
            ))}
          </ul>
        )}
        <nav aria-label={t('runs.list.pages')} className="mt-3 flex gap-3">
          {before && <Button onClick={() => go({ search, state })}>{t('runs.list.newest')}</Button>}
          {known.data?.next && <Button onClick={() => go({ search, state, before: known.data!.next! })}>{t('runs.list.older')}</Button>}
        </nav>
      </KnownPart>
    </Page>
  )
}

export function Cost({ usd }: { usd: string }) {
  const { t, language } = useTexts()
  if (Number(usd) === 0) return null
  const amount = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'USD', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(usd))
  return <p>{t('runs.cost', { amount })}</p>
}
